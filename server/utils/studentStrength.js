import {
  isPGClassEntity,
  canonicalizeDepartment,
  resolveClassOwningDepartment
} from '../routes/marks.js';
import {
  resolveAuthoritativeHodAuthorization,
  isClassInHodScope
} from './hodAuthorization.js';

export function normalizeClassId(value) {
  return String(value || '').trim().toUpperCase();
}

/**
 * Authoritative HOD authorization check used by Nominal Roll and Student Strength endpoints.
 * Delegates to resolveAuthoritativeHodAuthorization() — fails closed when the appointment
 * registry is unavailable, vacant, expired, ambiguous, or when staff is inactive.
 */
export async function resolveHodNominalStrengthAuthorization(db, staffRecord) {
  return resolveAuthoritativeHodAuthorization(db, staffRecord);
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
    return isClassInHodScope(cls, hodDept);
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
