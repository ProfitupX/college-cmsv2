import {
  canonicalizeDepartment,
  isPGClassEntity,
  resolveClassOwningDepartment,
  getDepartmentAliases
} from '../routes/marks.js';

const CANONICAL_TO_DEPT_CODE = {
  'Information Technology': 'IT',
  'Computer Science and Engineering': 'CSE',
  'Artificial Intelligence and Data Science': 'AI&DS',
  'Electrical and Electronics Engineering': 'EEE',
  'Electronics and Communication Engineering': 'ECE',
  'Mechanical Engineering': 'MECH',
  'Civil Engineering': 'CIVIL',
  'Science and Humanities': 'S&H'
};

const VALID_SH_YEAR_LABELS = new Set(['I', '1']);
const VALID_CORE_UG_YEAR_LABELS = new Set(['II', 'III', 'IV', '2', '3', '4']);
const VALID_PG_YEAR_LABELS = new Set(['I', 'II', '1', '2']);

/**
 * Checks whether a staff database record represents an active account.
 * Fails closed when:
 *  - staffRecord or id is missing
 *  - is_active property is present and is null, undefined, or !== 1
 *  - status property is present and is null, undefined, empty, or !== 'active'
 *  - neither is_active nor status is verifiable on the record (unless allowLegacyNoStatusColumns is explicitly true)
 */
export function isStaffRecordActive(staffRecord, { allowLegacyNoStatusColumns = false } = {}) {
  if (!staffRecord || !staffRecord.id) return false;

  const hasIsActiveProp = Object.prototype.hasOwnProperty.call(staffRecord, 'is_active');
  const hasStatusProp = Object.prototype.hasOwnProperty.call(staffRecord, 'status');

  if (!hasIsActiveProp && !hasStatusProp) {
    return Boolean(allowLegacyNoStatusColumns);
  }

  if (hasIsActiveProp) {
    if (staffRecord.is_active === null || staffRecord.is_active === undefined || staffRecord.is_active === '') {
      return false;
    }
    if (Number(staffRecord.is_active) !== 1) {
      return false;
    }
  }

  if (hasStatusProp) {
    if (staffRecord.status === null || staffRecord.status === undefined) {
      return false;
    }
    const cleanStatus = String(staffRecord.status).trim().toLowerCase();
    if (cleanStatus !== 'active') {
      return false;
    }
  }

  return true;
}

/**
 * Verifies staff active status against the database schema.
 * If the staff record already carries is_active or status, validates strictly via isStaffRecordActive().
 * If neither property is present (e.g. legacy staffs schema without those columns), checks
 * INFORMATION_SCHEMA.COLUMNS and only permits legacy mode when neither column exists in staffs.
 */
export async function resolveStaffActiveStatus(db, staffRecord) {
  if (!staffRecord || !staffRecord.id) return false;

  const hasIsActiveProp = Object.prototype.hasOwnProperty.call(staffRecord, 'is_active');
  const hasStatusProp = Object.prototype.hasOwnProperty.call(staffRecord, 'status');

  if (hasIsActiveProp || hasStatusProp) {
    return isStaffRecordActive(staffRecord);
  }

  try {
    const [cols] = await db.execute(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'staffs' AND COLUMN_NAME IN ('is_active', 'status')`
    );
    const hasSchemaStatusCols = Array.isArray(cols) && cols.length > 0;
    return isStaffRecordActive(staffRecord, { allowLegacyNoStatusColumns: !hasSchemaStatusCols });
  } catch {
    return false;
  }
}

/**
 * Queries department_hod_appointments for active appointments matching a canonical department.
 * Supports both (effective_from, effective_to) and legacy (appointed_at, relieved_at) schemas,
 * with or without department_code.
 * Strictly throws ER_NO_SUCH_TABLE (or any DB error) rather than falling back to staffs.role.
 */
async function queryActiveAppointmentsForDepartment(db, canonicalDept) {
  const deptCode = CANONICAL_TO_DEPT_CODE[canonicalDept] || canonicalDept;
  const aliases = getDepartmentAliases(canonicalDept);
  const placeholders = aliases.length > 0 ? aliases.map(() => '?').join(', ') : "''";
  const searchPattern = `%${canonicalDept.toLowerCase()}%`;

  const queries = [
    {
      sql: `SELECT dha.id AS appointment_id, dha.staff_id, dha.is_active AS appt_is_active,
                   dha.effective_from, dha.effective_to, dha.department_code, dha.department_name,
                   s.id, s.name, s.email, s.department, s.role
            FROM department_hod_appointments dha
            JOIN staffs s ON s.id = dha.staff_id
            WHERE dha.is_active = 1
              AND (
                dha.department_code = ?
                OR dha.department_name IN (${placeholders})
                OR LOWER(dha.department_name) LIKE ?
              )
              AND (dha.effective_from <= NOW())
              AND (dha.effective_to IS NULL OR dha.effective_to >= NOW())
            ORDER BY dha.effective_from DESC`,
      params: [deptCode, ...aliases, searchPattern]
    },
    {
      sql: `SELECT dha.id AS appointment_id, dha.staff_id, dha.is_active AS appt_is_active,
                   dha.effective_from, dha.effective_to, dha.department_name,
                   s.id, s.name, s.email, s.department, s.role
            FROM department_hod_appointments dha
            JOIN staffs s ON s.id = dha.staff_id
            WHERE dha.is_active = 1
              AND (dha.department_name IN (${placeholders}) OR LOWER(dha.department_name) LIKE ?)
              AND (dha.effective_from <= NOW())
              AND (dha.effective_to IS NULL OR dha.effective_to >= NOW())
            ORDER BY dha.effective_from DESC`,
      params: [...aliases, searchPattern]
    },
    {
      sql: `SELECT dha.id AS appointment_id, dha.staff_id, dha.is_active AS appt_is_active,
                   dha.appointed_at AS effective_from, dha.relieved_at AS effective_to, dha.department_name,
                   s.id, s.name, s.email, s.department, s.role
            FROM department_hod_appointments dha
            JOIN staffs s ON s.id = dha.staff_id
            WHERE dha.is_active = 1
              AND (dha.department_name IN (${placeholders}) OR LOWER(dha.department_name) LIKE ?)
              AND (dha.appointed_at <= NOW())
              AND (dha.relieved_at IS NULL OR dha.relieved_at >= NOW())
            ORDER BY dha.appointed_at DESC`,
      params: [...aliases, searchPattern]
    }
  ];

  let lastColErr = null;
  for (const q of queries) {
    try {
      const [rows] = await db.execute(q.sql, q.params);
      return rows || [];
    } catch (err) {
      if (err && (err.code === 'ER_BAD_FIELD_ERROR' || err.errno === 1054)) {
        lastColErr = err;
        continue;
      }
      throw err;
    }
  }
  throw lastColErr;
}

/**
 * Authoritative HOD authorization resolver.
 * Requires:
 *  1. Verified staff identity (from token + resolveActingStaff)
 *  2. Active staff account status
 *  3. Canonical department mapping
 *  4. Active, non-expired, unambiguous HOD appointment in department_hod_appointments
 *
 * Fails closed on missing appointment table, DB errors, vacant/expired/future appointments,
 * multiple active appointments, or department mismatches.
 */
export async function resolveAuthoritativeHodAuthorization(db, staffRecord) {
  const activeStaff = await resolveStaffActiveStatus(db, staffRecord);
  if (!activeStaff) {
    return {
      authorized: false,
      hodCanonical: null,
      hodDept: staffRecord?.department || '',
      reason: 'INACTIVE_OR_MISSING_STAFF'
    };
  }

  const hodDept = staffRecord.department || '';
  const hodCanonical = canonicalizeDepartment(hodDept);
  if (!hodCanonical) {
    return {
      authorized: false,
      hodCanonical: null,
      hodDept,
      reason: 'INVALID_DEPARTMENT'
    };
  }

  let apptRows;
  try {
    apptRows = await queryActiveAppointmentsForDepartment(db, hodCanonical);
  } catch (err) {
    const isMissingTable = Boolean(
      err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02')
    );
    if (isMissingTable) {
      return {
        authorized: false,
        hodCanonical,
        hodDept,
        reason: 'APPOINTMENT_REGISTRY_UNAVAILABLE'
      };
    }
    throw err;
  }

  const now = new Date();
  const validRows = (apptRows || []).filter(appt => {
    if (appt.appt_is_active !== undefined && Number(appt.appt_is_active) !== 1) return false;
    if (appt.effective_from && new Date(appt.effective_from) > now) return false;
    if (appt.effective_to && new Date(appt.effective_to) < now) return false;
    const apptStaffDept = canonicalizeDepartment(appt.department);
    if (apptStaffDept !== hodCanonical) return false;
    return true;
  });

  if (validRows.length !== 1) {
    return {
      authorized: false,
      hodCanonical,
      hodDept,
      reason: validRows.length > 1 ? 'AMBIGUOUS_APPOINTMENTS' : 'NO_ACTIVE_APPOINTMENT'
    };
  }

  const activeAppt = validRows[0];
  const authorized = String(activeAppt.staff_id || activeAppt.id) === String(staffRecord.id);

  return {
    authorized,
    hodCanonical,
    hodDept: hodCanonical,
    appointment: authorized ? activeAppt : null,
    mode: 'APPOINTMENT_REGISTRY',
    reason: authorized ? 'AUTHORIZED' : 'NOT_APPOINTED_HOD'
  };
}

/**
 * Determines whether a class falls within an authorized HOD's department scope:
 * - Science & Humanities HOD: First-Year UG classes ONLY (year_label I/1, strictly excludes PG and other years).
 * - Core Engineering HOD: Own department UG Years II, III, IV + owning PG programmes (year_label I/II).
 * - Rejects unknown, missing, and unsupported year labels.
 */
export function isClassInHodScope(cls, hodDept) {
  if (!cls || !hodDept) return false;
  const hodCanonical = canonicalizeDepartment(hodDept);
  if (!hodCanonical) return false;

  const isPG = isPGClassEntity(cls);
  const yearUpper = String(cls.year_label || '').trim().toUpperCase();
  const owningDept = resolveClassOwningDepartment(cls);

  if (hodCanonical === 'Science and Humanities') {
    if (isPG) return false;
    if (!VALID_SH_YEAR_LABELS.has(yearUpper)) return false;
    return owningDept === 'Science and Humanities' || !owningDept || owningDept === hodCanonical;
  }

  if (isPG) {
    if (!VALID_PG_YEAR_LABELS.has(yearUpper)) return false;
    return owningDept === hodCanonical;
  }

  if (!VALID_CORE_UG_YEAR_LABELS.has(yearUpper)) {
    return false;
  }

  return owningDept === hodCanonical;
}

const LEGACY_STAFF_ID_GROUPS = [
  ['S_CHITRA', 'FAC002'],
  ['S_NAVEENKARTHICK', 'FAC_IT_103'],
  ['S_MAREESWARI', 'FAC006'],
  ['S_KARUNYA', 'FAC010', 'FAC026'],
  ['S_RICHARD', 'FAC017'],
  ['S_KESAVA', 'FAC005'],
  ['S_UDHAYA', 'FAC004'],
  ['S_BHAVANI', 'FAC_IT_101'],
  ['S_VENNIMALAI', 'FAC052'],
  ['S_RATHIMALA', 'FAC016'],
  ['S_JENIFER', 'FAC021'],
  ['S_NAGARAJAN', 'FAC053'],
  ['S_HARIKISHORE', 'FAC054'],
  ['S_NAGARAJA', 'FAC055'],
  ['S_SURULIMANI', 'FAC_MECH_101'],
  ['S_CHAKRAVARTHY', 'FAC_MECH_102'],
  ['S_ARUN', 'FAC_MECH_103'],
  ['S_SIVAGANESAN', 'FAC_MECH_104'],
  ['S_RAJAKARTHICK', 'FAC_EEE_103'],
  ['S_MALAR', 'FAC038']
];

/**
 * Resolves all authorized staff IDs (current ID, exact normalized same-email staff records,
 * and verified explicit legacy staff ID mappings) without email substring matching.
 */
export async function resolveFacultyStaffIds(db, staffRecord) {
  if (!staffRecord || !staffRecord.id) return [];
  const primaryId = String(staffRecord.id).trim();
  const idSet = new Set([primaryId]);
  const cleanEmail = String(staffRecord.email || '').trim().toLowerCase();

  if (cleanEmail) {
    const [aliasRows] = await db.execute(
      `SELECT id FROM staffs WHERE id = ? OR (LOWER(email) = LOWER(?) AND email IS NOT NULL AND TRIM(email) <> '')`,
      [primaryId, cleanEmail]
    );
    for (const row of (aliasRows || [])) {
      if (row && row.id) idSet.add(String(row.id).trim());
    }
  }

  for (const idGroup of LEGACY_STAFF_ID_GROUPS) {
    if (idGroup.some(aliasId => idSet.has(aliasId))) {
      for (const aliasId of idGroup) {
        idSet.add(aliasId);
      }
    }
  }

  return Array.from(idSet);
}
