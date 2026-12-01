/**
 * MarkHub Academic Cycle Management - Server-Side Institutional Enforcement Utility
 *
 * Implements strict, fail-closed server-side gating for all marks-bearing write routes:
 * 1. Fail-closed policy: Missing schema, missing active academic year, or unconfigured cycles reject writes.
 * 2. Institutional lock enforcement: COMPLETED or LOCKED cycles block all writes regardless of individual session unlocks.
 * 3. 48-Hour Reopening Expiry (Decision 1): Server-side time check rejects writes once reopening window expires.
 * 4. Hierarchical row-level locking: Eliminates deadlocks across concurrent staff writes and admin lifecycle changes.
 * 5. Authoritative historical association: Validates persisted cycle binding on existing sessions.
 */

import { verifyAuthToken } from './auth.js';
import db from '../db.js';

/**
 * Normalizes session labels using strict accepted aliases.
 * Returns null if label is ambiguous or unrecognized (fail-closed).
 */
export function normalizeSessionLabel(sessionLabel) {
  if (!sessionLabel || typeof sessionLabel !== 'string') return null;
  const clean = sessionLabel.trim().toLowerCase();

  const ia1Aliases = [
    'internal1',
    'ia1',
    'internal assessment 1',
    'odd_internal_1',
    'even_internal_1',
    'internal 1'
  ];
  if (ia1Aliases.includes(clean)) return 'INTERNAL_1';

  const ia2Aliases = [
    'internal2',
    'ia2',
    'internal assessment 2',
    'odd_internal_2',
    'even_internal_2',
    'internal 2'
  ];
  if (ia2Aliases.includes(clean)) return 'INTERNAL_2';

  return null;
}

/**
 * Verifies caller authentication and extracts user identity.
 */
export function authenticateCaller(req) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : null;
  const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

  if (!user || !user.id) {
    return { authenticated: false, status: 401, error: 'Authentication required to perform this action.' };
  }
  return { authenticated: true, user };
}

/**
 * Resolves and verifies cycle status for new or subject/class-scoped writes.
 * Executed within the caller's active database transaction (conn).
 */
export async function resolveAndVerifyCycleForWrite(conn, { classId, subjectId, sessionLabel }) {
  // 1. Fail closed on missing schema
  try {
    await conn.execute('SELECT 1 FROM assessment_cycles LIMIT 1 FOR SHARE');
  } catch (err) {
    const isMissing = err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02';
    if (isMissing) {
      return {
        allowed: false,
        status: 503,
        code: 'SCHEMA_NOT_INSTALLED',
        error: 'Academic cycle schema is not installed. Marks write operations fail closed.'
      };
    }
    throw err;
  }

  // 2. Preliminary metadata check for class (snapshot read to resolve semester parity without holding locks)
  const [classMetaRows] = await conn.execute(
    'SELECT id, academic_year, semester FROM classes WHERE id = ?',
    [classId]
  );
  if (classMetaRows.length === 0) {
    return {
      allowed: false,
      status: 404,
      code: 'CLASS_NOT_FOUND',
      error: `Target class '${classId}' does not exist.`
    };
  }
  const clsMeta = classMetaRows[0];

  const semNum = parseInt(clsMeta.semester, 10);
  if (isNaN(semNum) || semNum < 1) {
    return {
      allowed: false,
      status: 400,
      code: 'SEMESTER_UNRESOLVED',
      error: `Class '${classId}' semester '${clsMeta.semester}' is invalid or undefined.`
    };
  }
  const parityPrefix = (semNum % 2 !== 0) ? 'ODD' : 'EVEN';

  const internalNum = normalizeSessionLabel(sessionLabel);
  if (!internalNum) {
    return {
      allowed: false,
      status: 400,
      code: 'UNKNOWN_SESSION_LABEL',
      error: `Unrecognized assessment session label '${sessionLabel}'. Allowed: internal1, internal2.`
    };
  }
  const targetCycleType = `${parityPrefix}_${internalNum}`;

  // 3. Global Lock Hierarchy: academic_years → assessment_cycles → classes → subjects → marks_sessions
  // Step 3a: Lock active academic year in SHARE mode
  const [ayRows] = await conn.execute(
    'SELECT id, code, is_current FROM academic_years WHERE is_current = 1 LIMIT 1 FOR SHARE'
  );
  if (ayRows.length === 0) {
    return {
      allowed: false,
      status: 409,
      code: 'NO_ACTIVE_ACADEMIC_YEAR',
      error: 'No active academic year designated in the system. Marks write operations fail closed.'
    };
  }
  const activeAY = ayRows[0];

  // Step 3b: Lock target assessment cycle in SHARE mode with MySQL NOW() evaluation
  const [cycleRows] = await conn.execute(
    `SELECT id, name, cycle_type, status, marks_entry_deadline, reopening_starts_at, reopening_expires_at,
            (CASE WHEN reopening_starts_at IS NOT NULL AND NOW() < reopening_starts_at THEN 1 ELSE 0 END) AS is_reopen_not_started,
            (CASE WHEN reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at THEN 1 ELSE 0 END) AS is_reopen_expired
     FROM assessment_cycles
     WHERE academic_year_id = ? AND cycle_type = ?
     FOR SHARE`,
    [activeAY.id, targetCycleType]
  );
  if (cycleRows.length === 0) {
    return {
      allowed: false,
      status: 409,
      code: 'CYCLE_NOT_CONFIGURED',
      error: `Required assessment cycle '${targetCycleType}' is not configured for Academic Year '${activeAY.code}'. Writes fail closed.`
    };
  }
  const cycle = cycleRows[0];

  // 4. Institutional lock enforcement on cycle
  if (['COMPLETED', 'LOCKED', 'FROZEN', 'ARCHIVED'].includes(cycle.status)) {
    return {
      allowed: false,
      status: 403,
      code: 'INSTITUTIONAL_CYCLE_LOCKED',
      error: `Institutional lock enforced: Assessment cycle '${cycle.name}' is ${cycle.status}. Marks entry, edits, and clearing are strictly barred.`
    };
  }

  if (cycle.status !== 'ACTIVE') {
    return {
      allowed: false,
      status: 403,
      code: 'INSTITUTIONAL_CYCLE_NOT_ACTIVE',
      error: `Assessment cycle '${cycle.name}' is ${cycle.status}. Marks entry is only permitted in ACTIVE cycles.`
    };
  }

  // 5. Server-side custom reopening schedule check (Enforced strictly with MySQL NOW())
  if (cycle.reopening_starts_at && Number(cycle.is_reopen_not_started) === 1) {
    return {
      allowed: false,
      status: 403,
      code: 'REOPENING_WINDOW_NOT_STARTED',
      error: `Institutional lock enforced: Reopening window for '${cycle.name}' has not started yet (scheduled to start at ${cycle.reopening_starts_at}). Writes are prohibited until the window opens.`
    };
  }

  if (cycle.reopening_expires_at && Number(cycle.is_reopen_expired) === 1) {
    try {
      if (conn && typeof conn.execute === 'function') {
        await conn.execute(
          `UPDATE assessment_cycles
           SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL
           WHERE id = ? AND status = 'ACTIVE' AND reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at`,
          [cycle.id]
        );
      }
      if (db && typeof db.execute === 'function') {
        await db.execute(
          `UPDATE assessment_cycles
           SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL
           WHERE id = ? AND status = 'ACTIVE' AND reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at`,
          [cycle.id]
        );
      }
    } catch (e) {
      console.warn('Auto-relock update error in resolveAndVerifyCycleForWrite:', e.message);
    }
    return {
      allowed: false,
      status: 403,
      code: 'REOPENING_WINDOW_EXPIRED',
      error: `Institutional lock enforced: The reopening window for '${cycle.name}' expired at ${cycle.reopening_expires_at}. The cycle has automatically returned to LOCKED status. Marks entry, edits, and clearing are strictly barred.`
    };
  }

  // Step 3c: Lock class in SHARE mode and validate alignment and parity under lock
  const [classRows] = await conn.execute(
    'SELECT id, academic_year, semester FROM classes WHERE id = ? FOR SHARE',
    [classId]
  );
  if (classRows.length === 0) {
    return {
      allowed: false,
      status: 404,
      code: 'CLASS_NOT_FOUND',
      error: `Target class '${classId}' does not exist.`
    };
  }
  const cls = classRows[0];

  // Re-read class semester and recalculate parity from authoritative locked row
  const lockedSemNum = parseInt(cls.semester, 10);
  if (isNaN(lockedSemNum) || lockedSemNum < 1) {
    return {
      allowed: false,
      status: 400,
      code: 'SEMESTER_UNRESOLVED',
      error: `Class '${classId}' locked semester '${cls.semester}' is invalid or undefined.`
    };
  }
  const lockedParityPrefix = (lockedSemNum % 2 !== 0) ? 'ODD' : 'EVEN';
  const lockedCycleType = `${lockedParityPrefix}_${internalNum}`;

  // Parity guard: verify locked semester parity matches the resolved cycle
  if (lockedCycleType !== targetCycleType || lockedParityPrefix !== parityPrefix) {
    return {
      allowed: false,
      status: 409,
      code: 'SEMESTER_PARITY_CONCURRENCY_CONFLICT',
      error: `Class '${classId}' semester changed concurrently from '${clsMeta.semester}' (${parityPrefix}) to '${cls.semester}' (${lockedParityPrefix}). Resolved cycle '${targetCycleType}' does not match locked class parity '${lockedCycleType}'. Write aborted.`
    };
  }

  const normAy = (v) => String(v || '').replace(/[\u2010-\u2015\u2212\s]/g, '-').trim();
  if (cls.academic_year && normAy(cls.academic_year) !== normAy(activeAY.code)) {
    return {
      allowed: false,
      status: 403,
      code: 'CLASS_ACADEMIC_YEAR_MISMATCH',
      error: `Class '${classId}' belongs to academic year '${cls.academic_year}', but active year is '${activeAY.code}'. Writes are prohibited.`
    };
  }

  // Step 3d: Lock subject in SHARE mode (if provided)
  let subjectData = null;
  if (subjectId) {
    const [subRows] = await conn.execute(
      'SELECT id, class_id, department, code, name FROM subjects WHERE id = ? FOR SHARE',
      [subjectId]
    );
    if (subRows.length > 0) subjectData = subRows[0];
  }

  return {
    allowed: true,
    academicYearId: activeAY.id,
    academicYear: activeAY.code,
    cycleId: cycle.id,
    cycleType: cycle.cycle_type,
    cycleName: cycle.name,
    class: cls,
    subject: subjectData
  };
}

/**
 * Validates institutional cycle status for an existing marks_sessions record.
 * Executes on the caller's connection (conn) adhering strictly to the global lock hierarchy:
 * academic_years (FOR SHARE) → assessment_cycles (FOR SHARE) → classes (FOR SHARE) → subjects (FOR SHARE) → marks_sessions (FOR UPDATE).
 */
export async function verifyExistingSessionCycleForWrite(conn, sessionId) {
  if (!sessionId) {
    return { allowed: false, status: 400, code: 'MISSING_SESSION_ID', error: 'Missing session ID.' };
  }

  // 1. Fail closed on missing schema
  try {
    await conn.execute('SELECT 1 FROM assessment_cycles LIMIT 1 FOR SHARE');
  } catch (err) {
    const isMissing = err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02';
    if (isMissing) {
      return {
        allowed: false,
        status: 503,
        code: 'SCHEMA_NOT_INSTALLED',
        error: 'Academic cycle schema is not installed. Session modifications fail closed.'
      };
    }
    throw err;
  }

  // 2. Preliminary read of marks session metadata (snapshot read, no lock)
  const [sessRows] = await conn.execute(
    `SELECT ms.id, ms.class_id, ms.subject_id, ms.academic_year_id, ms.assessment_cycle_id,
            ms.status AS session_status, ms.status, ms.is_archived
     FROM marks_sessions ms
     WHERE ms.id = ?`,
    [sessionId]
  );

  if (sessRows.length === 0) {
    return { allowed: false, status: 404, code: 'SESSION_NOT_FOUND', error: `Marks session '${sessionId}' not found.` };
  }
  const session = sessRows[0];

  // 3. Unmapped sessions quarantine check (fail closed immediately)
  if (session.is_archived === 1 || !session.assessment_cycle_id) {
    return {
      allowed: false,
      status: 403,
      code: 'SESSION_UNMAPPED_TO_CYCLE',
      error: `Marks session '${sessionId}' has no verified assessment cycle association (or is soft-archived). Modifications are locked pending Examination Cell ledger certification.`
    };
  }

  // 4. Global Lock Order:
  // Step 4a: Lock academic_years in SHARE mode
  let ayId = session.academic_year_id;
  if (ayId) {
    await conn.execute('SELECT id, code, is_current FROM academic_years WHERE id = ? FOR SHARE', [ayId]);
  } else {
    const [currAy] = await conn.execute('SELECT id, code, is_current FROM academic_years WHERE is_current = 1 LIMIT 1 FOR SHARE');
    if (currAy.length > 0) ayId = currAy[0].id;
  }

  // Step 4b: Lock assessment_cycles in SHARE mode with MySQL NOW() evaluation
  const [cycleRows] = await conn.execute(
    `SELECT id, academic_year_id, name, cycle_type, status, marks_entry_deadline, reopening_starts_at, reopening_expires_at,
            (CASE WHEN reopening_starts_at IS NOT NULL AND NOW() < reopening_starts_at THEN 1 ELSE 0 END) AS is_reopen_not_started,
            (CASE WHEN reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at THEN 1 ELSE 0 END) AS is_reopen_expired
     FROM assessment_cycles
     WHERE id = ? FOR SHARE`,
    [session.assessment_cycle_id]
  );

  if (cycleRows.length === 0) {
    return {
      allowed: false,
      status: 409,
      code: 'CYCLE_NOT_CONFIGURED',
      error: `Assessment cycle ID '${session.assessment_cycle_id}' bound to session '${sessionId}' does not exist.`
    };
  }
  const cycle = cycleRows[0];

  // 5. Institutional lock check on cycle
  if (['COMPLETED', 'LOCKED', 'FROZEN', 'ARCHIVED'].includes(cycle.status)) {
    return {
      allowed: false,
      status: 403,
      code: 'INSTITUTIONAL_CYCLE_LOCKED',
      error: `Institutional lock enforced: Associated cycle '${cycle.name}' is ${cycle.status}. Writes, deletions, and unfreezes are strictly barred.`
    };
  }

  if (cycle.status !== 'ACTIVE') {
    return {
      allowed: false,
      status: 403,
      code: 'INSTITUTIONAL_CYCLE_NOT_ACTIVE',
      error: `Associated cycle '${cycle.name}' is ${cycle.status}. Modifications permitted only when cycle is ACTIVE.`
    };
  }

  // 6. Server-side custom reopening schedule check (Enforced strictly with MySQL NOW())
  if (cycle.reopening_starts_at && Number(cycle.is_reopen_not_started) === 1) {
    return {
      allowed: false,
      status: 403,
      code: 'REOPENING_WINDOW_NOT_STARTED',
      error: `Institutional lock enforced: Reopening window for '${cycle.name}' has not started yet (scheduled to start at ${cycle.reopening_starts_at}). Writes are prohibited until the window opens.`
    };
  }

  if (cycle.reopening_expires_at && Number(cycle.is_reopen_expired) === 1) {
    try {
      if (conn && typeof conn.execute === 'function') {
        await conn.execute(
          `UPDATE assessment_cycles
           SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL
           WHERE id = ? AND status = 'ACTIVE' AND reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at`,
          [cycle.id]
        );
      }
      if (db && typeof db.execute === 'function') {
        await db.execute(
          `UPDATE assessment_cycles
           SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL
           WHERE id = ? AND status = 'ACTIVE' AND reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at`,
          [cycle.id]
        );
      }
    } catch (e) {
      console.warn('Auto-relock update error in verifyExistingSessionCycleForWrite:', e.message);
    }
    return {
      allowed: false,
      status: 403,
      code: 'REOPENING_WINDOW_EXPIRED',
      error: `Institutional lock enforced: Reopening window for '${cycle.name}' expired at ${cycle.reopening_expires_at}. The cycle has automatically returned to LOCKED status. Marks modifications are strictly barred.`
    };
  }

  // Step 4c: Lock classes in SHARE mode (if class_id present)
  let classData = null;
  if (session.class_id) {
    const [cRows] = await conn.execute('SELECT id, academic_year, semester FROM classes WHERE id = ? FOR SHARE', [session.class_id]);
    if (cRows.length > 0) classData = cRows[0];
  }

  // Step 4d: Lock subjects in SHARE mode (if subject_id present)
  let subjectData = null;
  if (session.subject_id) {
    const [sRows] = await conn.execute('SELECT id, class_id, department, code, name FROM subjects WHERE id = ? FOR SHARE', [session.subject_id]);
    if (sRows.length > 0) subjectData = sRows[0];
  }

  // Step 4e: Lock marks_sessions in EXCLUSIVE (FOR UPDATE) mode
  const [lockedSessionRows] = await conn.execute(
    `SELECT ms.id, ms.class_id, ms.subject_id, ms.academic_year_id, ms.assessment_cycle_id,
            ms.status AS session_status, ms.status, ms.is_archived
     FROM marks_sessions ms
     WHERE ms.id = ? FOR UPDATE`,
    [sessionId]
  );
  const lockedSession = lockedSessionRows.length > 0 ? lockedSessionRows[0] : session;

  return {
    allowed: true,
    session: {
      ...lockedSession,
      cycle_name: cycle.name,
      cycle_type: cycle.cycle_type,
      cycle_status: cycle.status,
      reopening_starts_at: cycle.reopening_starts_at,
      reopening_expires_at: cycle.reopening_expires_at,
      is_reopen_not_started: cycle.is_reopen_not_started,
      is_reopen_expired: cycle.is_reopen_expired
    },
    cycle,
    subject: subjectData,
    class: classData
  };
}

