import {
  isPGClassEntity,
  canonicalizeDepartment,
  isClassAuthorizedForHod,
  resolveClassOwningDepartment,
  getActiveDepartmentHod
} from '../routes/marks.js';

export function normalizeClassId(value) {
  return String(value || '').trim().toUpperCase();
}

/**
 * Narrowly scoped HOD authorization check used EXCLUSIVELY by Nominal Roll
 * and Student Strength endpoints. Does NOT affect marks-entry, unlock,
 * approval, notification, or declaration workflows.
 *
 * Case 1 (department_hod_appointments exists):
 *   Strictly uses getActiveDepartmentHod() — fails closed if vacant, expired,
 *   or belonging to another staff member. Never falls back to staffs.
 * Case 2 (MySQL confirms ER_NO_SUCH_TABLE / errno 1146):
 *   Allows active staff with role === 'hod' whose canonical department matches.
 * All other DB errors fail closed (re-thrown).
 */
export async function resolveHodNominalStrengthAuthorization(db, staffRecord) {
  if (!staffRecord || !staffRecord.id) {
    return { authorized: false, hodCanonical: null, hodDept: '' };
  }

  if (staffRecord.is_active !== undefined && Number(staffRecord.is_active) !== 1) {
    return { authorized: false, hodCanonical: null, hodDept: '' };
  }
  if (
    staffRecord.status !== undefined &&
    ['inactive', 'disabled', 'suspended', 'terminated'].includes(String(staffRecord.status || '').trim().toLowerCase())
  ) {
    return { authorized: false, hodCanonical: null, hodDept: '' };
  }

  const hodDept = staffRecord.department || '';
  const hodCanonical = canonicalizeDepartment(hodDept);
  if (!hodCanonical) {
    return { authorized: false, hodCanonical: null, hodDept };
  }

  let tableExists = false;
  try {
    await db.execute('SELECT 1 FROM department_hod_appointments LIMIT 1');
    tableExists = true;
  } catch (err) {
    const isMissingTable = Boolean(
      err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02')
    );
    if (!isMissingTable) {
      throw err;
    }
    tableExists = false;
  }

  if (tableExists) {
    const activeDeptHod = await getActiveDepartmentHod(db, hodCanonical);
    const authorized = Boolean(activeDeptHod && String(staffRecord.id) === String(activeDeptHod.id));
    return {
      authorized,
      hodCanonical,
      hodDept,
      mode: 'APPOINTMENT_REGISTRY'
    };
  }

  const isHodRole = String(staffRecord.role || '').trim().toLowerCase() === 'hod';
  return {
    authorized: isHodRole,
    hodCanonical,
    hodDept,
    mode: 'MISSING_TABLE_FALLBACK'
  };
}

/**
 * Compute unique enrolled student strength across mutually exclusive categories:
 * - UG Students (II, III and IV Years)
 * - First Year Students (I Year UG)
 * - PG Students (all valid PG programmes)
 * - Overall Students (UG + First Year + PG)
 *
 * Uses actual students <-> classes relationships only (never mark-entry sessions or snapshots).
 * Ensures no student ID is double-counted across categories.
 */
export async function computeStudentStrength(db, { isPrivileged = false, hodDept = '' } = {}) {
  const [allClasses] = await db.execute(
    `SELECT id, name, department, year_label, semester, section, academic_year, batch
     FROM classes`
  );

  const authorizedClasses = (allClasses || []).filter(cls => {
    if (isPrivileged) return true;
    return isClassAuthorizedForHod(cls, hodDept);
  });

  if (authorizedClasses.length === 0) {
    return {
      scope: isPrivileged ? 'COLLEGE_WIDE' : 'DEPARTMENT_SCOPED',
      department: isPrivileged ? null : (canonicalizeDepartment(hodDept) || hodDept || null),
      ugStudents: 0,
      firstYearStudents: 0,
      pgStudents: 0,
      overallStudents: 0,
      hasPgProgrammes: false
    };
  }

  const classCategoryById = new Map();
  let hasPgProgrammes = false;

  for (const cls of authorizedClasses) {
    const normId = normalizeClassId(cls.id);
    if (!normId) continue;
    const isPG = isPGClassEntity(cls);
    if (isPG) {
      hasPgProgrammes = true;
      classCategoryById.set(normId, 'PG');
      continue;
    }

    const yearUpper = String(cls.year_label || '').trim().toUpperCase();
    const owningDept = resolveClassOwningDepartment(cls);
    const isFirstYear = yearUpper === 'I' || yearUpper === '1' || owningDept === 'Science and Humanities';
    if (isFirstYear) {
      classCategoryById.set(normId, 'FIRST_YEAR');
    } else if (['II', 'III', 'IV', '2', '3', '4'].includes(yearUpper)) {
      classCategoryById.set(normId, 'UG');
    }
  }

  const classIds = authorizedClasses.map(c => c.id);
  const placeholders = classIds.map(() => '?').join(',');
  const [studentRows] = await db.execute(
    `SELECT DISTINCT id, class_id
     FROM students
     WHERE class_id IN (${placeholders})`,
    classIds
  );

  const seenStudentIds = new Set();
  const pgSet = new Set();
  const firstYearSet = new Set();
  const ugSet = new Set();

  for (const row of (studentRows || [])) {
    const sid = String(row.id || '').trim();
    if (!sid || seenStudentIds.has(sid)) continue;
    const category = classCategoryById.get(normalizeClassId(row.class_id));
    if (!category) continue;

    seenStudentIds.add(sid);
    if (category === 'PG') {
      pgSet.add(sid);
    } else if (category === 'FIRST_YEAR') {
      firstYearSet.add(sid);
    } else if (category === 'UG') {
      ugSet.add(sid);
    }
  }

  const ugStudents = ugSet.size;
  const firstYearStudents = firstYearSet.size;
  const pgStudents = pgSet.size;
  const overallStudents = ugStudents + firstYearStudents + pgStudents;

  return {
    scope: isPrivileged ? 'COLLEGE_WIDE' : 'DEPARTMENT_SCOPED',
    department: isPrivileged ? null : (canonicalizeDepartment(hodDept) || hodDept || null),
    ugStudents,
    firstYearStudents,
    pgStudents,
    overallStudents,
    hasPgProgrammes
  };
}
