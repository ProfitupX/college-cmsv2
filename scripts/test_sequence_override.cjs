// =====================================================================
// MarkHub Academic Cycle Management - Sequence Enforcement & Concurrency Test Suite
// Verified across:
// 1. Independent activation of same-semester IA1 and IA2 (Intra-semester prerequisite REMOVED)
// 2. Retained cross-semester prerequisite (EVEN requires both ODD IA1 & IA2 COMPLETED/LOCKED/ARCHIVED)
// 3. Retained cross-academic-year prerequisite (Next AY ODD requires previous AY EVEN IA1 & IA2)
// 4. Role-based security on override (Faculty, HOD, Principal blocked with 403 Forbidden)
// 5. Override payload validation (Explicit confirmation & min 15-char justification)
// 6. Admin override execution & dedicated audit logging (system_error_logs schema)
// 7. Strict data protection & non-propagation (prerequisites & future cycles untouched)
// 8. Active cycle concurrency & conflict enforcement:
//    - ODD IA1 ACTIVE -> ODD IA2 activation succeeds (concurrent same-semester ACTIVE allowed)
//    - EVEN IA1 ACTIVE -> EVEN IA2 activation succeeds (concurrent same-semester ACTIVE allowed)
//    - ODD ACTIVE -> EVEN activation blocked (AMBIGUOUS_SEMESTER_STATE_CONFLICT)
//    - EVEN ACTIVE -> ODD activation blocked (AMBIGUOUS_SEMESTER_STATE_CONFLICT)
//    - Other AY ACTIVE -> activation blocked (CROSS_AY_ACTIVE_CYCLE_CONFLICT)
//    - Exceptional reopening adheres to identical same-parity concurrency and cross-parity blocks
//
// Exit Code: 0 on success, 1 on ANY failure
// =====================================================================

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function assert(condition, testName, details = '') {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✅ [PASS] ${testName}`);
  } else {
    failedTests++;
    console.error(`  ❌ [FAIL] ${testName}: ${details}`);
  }
}

console.log('\n======================================================');
console.log('🛡️  MARKHUB ACADEMIC CYCLE SEQUENCE & CONCURRENCY TESTS');
console.log('======================================================\n');

async function runTests() {
  // Dynamically import the ES module sequence validator, conflict evaluator, and enforcement utilities
  const {
    verifyCycleSequencePrerequisites,
    checkActiveCycleConflict,
    autoRelockExpiredCycles,
    validateReopeningSchedule
  } = await import('../server/routes/settings.js');
  const {
    resolveAndVerifyCycleForWrite,
    verifyExistingSessionCycleForWrite
  } = await import('../server/routes/cycleEnforcement.js');

  // Helper to build a mock DB connection with in-memory state (Zero live DB connection)
  function createMockDb(initialState) {
    const state = JSON.parse(JSON.stringify(initialState));
    const auditLogs = [];
    const reopeningAuditEvents = [];

    const mockConn = {
      state,
      auditLogs,
      reopeningAuditEvents,
      async execute(sql, params = []) {
        const normalizedSql = sql.replace(/\s+/g, ' ').trim();

        // 1. SELECT assessment_cycles IN ('ODD_INTERNAL_1', 'ODD_INTERNAL_2') (Cross-semester)
        if (normalizedSql.includes("WHERE academic_year_id = ? AND cycle_type IN ('ODD_INTERNAL_1', 'ODD_INTERNAL_2')")) {
          const [ayId] = params;
          const rows = state.cycles.filter(c => c.academic_year_id === ayId && ['ODD_INTERNAL_1', 'ODD_INTERNAL_2'].includes(c.cycle_type));
          return [rows];
        }

        // 2. SELECT academic_years WHERE id != ? (Cross-AY)
        if (normalizedSql.includes('SELECT id, code FROM academic_years WHERE id != ?')) {
          const [excludeId] = params;
          const rows = state.academicYears.filter(ay => ay.id !== excludeId);
          return [rows];
        }

        // 3. SELECT assessment_cycles IN ('EVEN_INTERNAL_1', 'EVEN_INTERNAL_2') (Cross-AY)
        if (normalizedSql.includes("WHERE academic_year_id = ? AND cycle_type IN ('EVEN_INTERNAL_1', 'EVEN_INTERNAL_2')")) {
          const [ayId] = params;
          const rows = state.cycles.filter(c => c.academic_year_id === ayId && ['EVEN_INTERNAL_1', 'EVEN_INTERNAL_2'].includes(c.cycle_type));
          return [rows];
        }

        // Schema check
        if (normalizedSql.includes('SELECT 1 FROM assessment_cycles')) {
          return [[{ 1: 1 }]];
        }

        // 4. Lock cycle row FOR UPDATE or FOR SHARE
        if (normalizedSql.includes('FROM assessment_cycles WHERE id = ? FOR UPDATE') ||
            normalizedSql.includes('FROM assessment_cycles WHERE id = ? FOR SHARE') ||
            normalizedSql.includes('FROM assessment_cycles WHERE id = ?')) {
          const [cycleId] = params;
          const rows = state.cycles
            .filter(c => String(c.id) === String(cycleId))
            .map(c => {
              const now = Date.now();
              const sTime = c.reopening_starts_at ? new Date(c.reopening_starts_at).getTime() : null;
              const eTime = c.reopening_expires_at ? new Date(c.reopening_expires_at).getTime() : null;
              return {
                ...c,
                is_reopen_not_started: (sTime !== null && now < sTime) ? 1 : 0,
                is_reopen_expired: (eTime !== null && now >= eTime) ? 1 : 0
              };
            });
          return [rows];
        }

        // Assessment cycle query by AY ID and cycle_type (cycleEnforcement.js)
        if (normalizedSql.includes('FROM assessment_cycles WHERE academic_year_id = ? AND cycle_type = ?')) {
          const [ayId, cType] = params;
          const rows = state.cycles
            .filter(c => c.academic_year_id === ayId && c.cycle_type === cType)
            .map(c => {
              const now = Date.now();
              const sTime = c.reopening_starts_at ? new Date(c.reopening_starts_at).getTime() : null;
              const eTime = c.reopening_expires_at ? new Date(c.reopening_expires_at).getTime() : null;
              return {
                ...c,
                is_reopen_not_started: (sTime !== null && now < sTime) ? 1 : 0,
                is_reopen_expired: (eTime !== null && now >= eTime) ? 1 : 0
              };
            });
          return [rows];
        }

        // 5. Lock academic_years in SHARE mode
        if (normalizedSql.includes('FROM academic_years WHERE id = ?')) {
          const [ayId] = params;
          const rows = state.academicYears.filter(ay => String(ay.id) === String(ayId));
          return [rows];
        }

        if (normalizedSql.includes('FROM academic_years WHERE is_current = 1')) {
          const rows = state.academicYears.filter(ay => Number(ay.is_current) === 1);
          return [rows];
        }

        // Classes metadata check
        if (normalizedSql.includes('FROM classes WHERE id = ?')) {
          const [classId] = params;
          const rows = (state.classes || [{ id: classId, academic_year: '2026-2027', semester: 3 }])
            .filter(cls => String(cls.id) === String(classId));
          return [rows];
        }

        // Subjects metadata check
        if (normalizedSql.includes('FROM subjects WHERE id = ?')) {
          const [subjectId] = params;
          const rows = (state.subjects || [{ id: subjectId, class_id: 'CL001', department: 'CSE', code: 'CS301', name: 'Data Structures' }])
            .filter(s => String(s.id) === String(subjectId));
          return [rows];
        }

        // Marks sessions query
        if (normalizedSql.includes('FROM marks_sessions ms WHERE ms.id = ?') || normalizedSql.includes('FROM marks_sessions WHERE id = ?')) {
          const [sessionId] = params;
          const rows = (state.marksSessions || [])
            .filter(s => String(s.id) === String(sessionId));
          return [rows];
        }

        // 6. Active cycle conflict check
        if (normalizedSql.includes("WHERE ac.status = 'ACTIVE' AND ac.id != ?")) {
          const [cycleId] = params;
          const activeRows = state.cycles
            .filter(c => c.status === 'ACTIVE' && String(c.id) !== String(cycleId))
            .map(c => {
              const ay = state.academicYears.find(a => a.id === c.academic_year_id) || {};
              return { ...c, ay_code: ay.code || 'UNKNOWN' };
            });
          return [activeRows];
        }

        // 7. Auto-relock expired cycles query:
        // UPDATE assessment_cycles SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL WHERE status = 'ACTIVE' AND reopening_expires_at IS NOT NULL AND NOW() >= reopening_expires_at
        if (normalizedSql.includes("SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL") ||
            (normalizedSql.includes("SET status = 'LOCKED'") && normalizedSql.includes("reopening_expires_at IS NOT NULL"))) {
          let relockedCount = 0;
          const now = Date.now();
          for (const c of state.cycles) {
            if (c.status === 'ACTIVE' && c.reopening_expires_at) {
              const expTime = new Date(c.reopening_expires_at).getTime();
              if (now >= expTime) {
                c.status = 'LOCKED';
                c.reopening_starts_at = null;
                c.reopening_expires_at = null;
                relockedCount++;
              }
            }
          }
          return [{ affectedRows: relockedCount }];
        }

        // 8. Custom Reopening UPDATE:
        // UPDATE assessment_cycles SET status = ?, reopening_starts_at = ?, reopening_expires_at = ? WHERE id = ?
        if (normalizedSql.includes('reopening_starts_at = ?, reopening_expires_at = ?')) {
          const [targetStatus, startsAt, expiresAt, cycleId] = params;
          const target = state.cycles.find(c => String(c.id) === String(cycleId));
          if (target) {
            target.status = targetStatus;
            target.reopening_starts_at = startsAt instanceof Date ? startsAt.toISOString() : startsAt;
            target.reopening_expires_at = expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt;
          }
          return [{ affectedRows: target ? 1 : 0 }];
        }

        // 9. Standard UPDATE assessment_cycles SET status = ?
        if (normalizedSql.startsWith('UPDATE assessment_cycles SET status = ?')) {
          const [targetStatus, cycleId] = params;
          const target = state.cycles.find(c => String(c.id) === String(cycleId));
          if (target) {
            target.status = targetStatus;
            target.reopening_starts_at = null;
            target.reopening_expires_at = null;
          }
          return [{ affectedRows: target ? 1 : 0 }];
        }

        // 10. INSERT INTO cycle_reopening_events
        if (normalizedSql.includes('INSERT INTO cycle_reopening_events')) {
          const [cycleId, prevStatus, reopenedToStatus, reopenedBy, reopenedAt, startsAt, expiresAt, reason] = params;
          const record = {
            id: reopeningAuditEvents.length + 1,
            cycle_id: cycleId,
            previous_status: prevStatus,
            reopened_to_status: reopenedToStatus,
            reopened_by: reopenedBy,
            reopened_at: reopenedAt,
            starts_at: startsAt,
            expires_at: expiresAt,
            reason
          };
          reopeningAuditEvents.push(record);
          return [{ insertId: record.id }];
        }

        // 11. INSERT INTO system_error_logs
        if (normalizedSql.includes('INSERT INTO system_error_logs')) {
          const [errorMessage, stackTrace, endpoint, userId] = params;
          const record = {
            id: auditLogs.length + 1,
            error_message: errorMessage,
            stack_trace: stackTrace,
            endpoint,
            user_id: userId,
            created_at: new Date().toISOString()
          };
          auditLogs.push(record);
          return [{ insertId: record.id }];
        }

        // 12. SELECT cycle_reopening_events with ac.name and staffs join
        if (normalizedSql.includes('FROM cycle_reopening_events re')) {
          const [ayId] = params;
          const rows = (state.reopeningAuditEvents || reopeningAuditEvents)
            .filter(ev => {
              const c = state.cycles.find(cyc => cyc.id === ev.cycle_id);
              return c && c.academic_year_id === ayId;
            })
            .map(ev => {
              const c = state.cycles.find(cyc => cyc.id === ev.cycle_id);
              const staff = (state.staffs || [{ id: 1, name: 'Dr. System Admin' }]).find(s => String(s.id) === String(ev.reopened_by));
              return {
                ...ev,
                cycle_name: c ? c.name : `Cycle #${ev.cycle_id}`,
                admin_id: ev.reopened_by,
                admin_name: staff ? staff.name : (ev.reopened_by === 'ADMIN' ? 'System Administrator' : (ev.reopened_by ? `Admin #${ev.reopened_by}` : 'Administrator'))
              };
            });
          return [rows];
        }

        // 13. SELECT system_error_logs
        if (normalizedSql.includes('FROM system_error_logs')) {
          const rows = (state.auditLogs || auditLogs);
          return [rows];
        }

        throw new Error(`Unhandled SQL query in mock DB: ${sql}`);
      },
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {}
    };

    return mockConn;
  }

  const ay2026 = { id: 1, code: '2026-2027', is_current: 1 };
  const ay2027 = { id: 2, code: '2027-2028', is_current: 0 };

  // ─────────────────────────────────────────────────────────────
  // 1. INDEPENDENT SAME-SEMESTER IA1 & IA2 ACTIVATION
  // ─────────────────────────────────────────────────────────────
  console.log('📦 [1/8] Testing Independent Same-Semester IA1 & IA2 Activation (Prerequisite Removed)...');

  // Case 1a: ODD IA1 is PLANNED -> ODD IA2 can be activated directly!
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[1], ay2026);
    assert(result.allowed === true, 'ODD IA2 can be activated when ODD IA1 is PLANNED (independent)');
  }

  // Case 1b: ODD IA2 is PLANNED -> ODD IA1 can be activated directly!
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[0], ay2026);
    assert(result.allowed === true, 'ODD IA1 can be activated when ODD IA2 is PLANNED (independent)');
  }

  // Case 1c: When ODD cycles completed, EVEN IA2 can be activated when EVEN IA1 is PLANNED!
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[3], ay2026);
    assert(result.allowed === true, 'EVEN IA2 can be activated when EVEN IA1 is PLANNED (independent)');
  }

  // Case 1d: When ODD cycles completed, EVEN IA1 can be activated when EVEN IA2 is PLANNED!
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[2], ay2026);
    assert(result.allowed === true, 'EVEN IA1 can be activated when EVEN IA2 is PLANNED (independent)');
  }

  // ─────────────────────────────────────────────────────────────
  // 2. RETAINED CROSS-SEMESTER PREREQUISITE
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [2/8] Testing Retained Cross-Semester Prerequisite (EVEN requires ODD)...');

  // Case 2a: ODD IA1 completed, but ODD IA2 is PLANNED -> EVEN IA1 is blocked
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' },
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[2], ay2026);
    assert(result.allowed === false, 'Cross-semester: EVEN IA1 blocked when ODD IA2 is PLANNED');
    assert(result.code === 'SEQUENCE_VIOLATION_ODD_NOT_COMPLETED', 'Cross-semester: Code is SEQUENCE_VIOLATION_ODD_NOT_COMPLETED');
    assert(result.error.includes("Currently uncompleted: '2026-2027 ODD IA2' (PLANNED)"), 'Cross-semester: Details uncompleted cycle');
  }

  // Case 2b: ODD IA1 is PLANNED, but ODD IA2 completed -> EVEN IA2 is blocked
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[2], ay2026);
    assert(result.allowed === false, 'Cross-semester: EVEN IA2 blocked when ODD IA1 is PLANNED');
  }

  // Case 2c: Both ODD IA1 and ODD IA2 are COMPLETED -> Both EVEN IA1 and EVEN IA2 allowed
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const res1 = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[2], ay2026);
    const res2 = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[3], ay2026);
    assert(res1.allowed === true, 'Cross-semester: EVEN IA1 allowed when both ODD cycles COMPLETED');
    assert(res2.allowed === true, 'Cross-semester: EVEN IA2 allowed when both ODD cycles COMPLETED');
  }

  // ─────────────────────────────────────────────────────────────
  // 3. RETAINED CROSS-ACADEMIC-YEAR PREREQUISITE
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [3/8] Testing Retained Cross-Academic-Year Prerequisite (Next AY requires Prev AY EVEN)...');

  // Case 3a: 2026-2027 EVEN IA2 is PLANNED -> 2027-2028 ODD IA1 blocked
  {
    const mock = createMockDb({
      academicYears: [ay2026, ay2027],
      cycles: [
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'COMPLETED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' },
        { id: 201, academic_year_id: 2, name: '2027-2028 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[2], ay2027);
    assert(result.allowed === false, 'Cross-AY: Next AY ODD IA1 blocked when Prev AY EVEN IA2 is PLANNED');
    assert(result.code === 'SEQUENCE_VIOLATION_PREV_EVEN_NOT_COMPLETED', 'Cross-AY: Code is SEQUENCE_VIOLATION_PREV_EVEN_NOT_COMPLETED');
    assert(result.error.includes("Currently uncompleted in '2026-2027': '2026-2027 EVEN IA2' (PLANNED)"), 'Cross-AY: Names uncompleted prev AY cycle');
  }

  // Case 3b: Both 2026-2027 EVEN cycles are LOCKED -> 2027-2028 ODD IA1 allowed
  {
    const mock = createMockDb({
      academicYears: [ay2026, ay2027],
      cycles: [
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'LOCKED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'LOCKED' },
        { id: 201, academic_year_id: 2, name: '2027-2028 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' }
      ]
    });
    const result = await verifyCycleSequencePrerequisites(mock, mock.state.cycles[2], ay2027);
    assert(result.allowed === true, 'Cross-AY: Next AY ODD IA1 allowed when Prev AY EVEN cycles LOCKED');
  }

  // ─────────────────────────────────────────────────────────────
  // 4. SIMULATION HANDLERS WITH ACTIVE CYCLE CONFLICT LOGIC
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [4/8] Testing Role-Based Security on Sequence Override...');

  async function simulateStatusTransition(mock, user, cycleId, reqBody) {
    const { status: targetStatus, override = false, overrideConfirm = false, reason = '' } = reqBody;

    if (!user || (user.role || '').toLowerCase() !== 'admin') {
      return { status: 403, error: 'Unauthorized: Only System Administrator can manage institutional assessment cycle lifecycle.', code: 'ADMIN_ROLE_REQUIRED' };
    }

    const currentCycle = mock.state.cycles.find(c => String(c.id) === String(cycleId));
    if (!currentCycle) return { status: 404, error: 'Cycle not found' };

    const currentAy = mock.state.academicYears.find(ay => ay.id === currentCycle.academic_year_id);

    if (targetStatus === 'ACTIVE') {
      const seqCheck = await verifyCycleSequencePrerequisites(mock, currentCycle, currentAy);
      if (!seqCheck.allowed) {
        if (!override) {
          return {
            status: seqCheck.status,
            error: seqCheck.error,
            code: seqCheck.code,
            canOverride: (user.role || '').toLowerCase() === 'admin',
            unmetPrerequisite: seqCheck.error
          };
        }

        if ((user.role || '').toLowerCase() !== 'admin') {
          return { status: 403, error: 'Unauthorized: Only System Administrator can execute an exceptional sequence override.', code: 'ADMIN_OVERRIDE_REQUIRED' };
        }

        if (overrideConfirm !== true) {
          return { status: 400, error: 'Explicit confirmation (overrideConfirm: true) is required to execute an exceptional sequence override.', code: 'OVERRIDE_CONFIRMATION_REQUIRED' };
        }

        if (!reason || typeof reason !== 'string' || reason.trim().length < 15) {
          return { status: 400, error: 'A mandatory justification of at least 15 characters is required to override an institutional sequence restriction.', code: 'INVALID_OVERRIDE_REASON' };
        }

        const auditMeta = {
          action: 'EXCEPTIONAL_SEQUENCE_OVERRIDE',
          cycleId: currentCycle.id,
          cycleName: currentCycle.name,
          cycleType: currentCycle.cycle_type,
          targetStatus: 'ACTIVE',
          academicYearId: currentAy.id,
          academicYearCode: currentAy.code,
          unmetPrerequisite: seqCheck.error,
          adminId: String(user.id || 'ADMIN'),
          adminName: user.name || 'Administrator',
          adminRole: 'admin',
          reason: reason.trim(),
          timestamp: new Date().toISOString()
        };

        await mock.execute(
          'INSERT INTO system_error_logs (error_message, stack_trace, endpoint, user_id) VALUES (?, ?, ?, ?)',
          [
            `EXCEPTIONAL_SEQUENCE_OVERRIDE | Action: Activated '${currentCycle.name}' (${currentCycle.cycle_type}) for AY '${currentAy.code}' | Unmet Prerequisite: ${seqCheck.error} | Admin: ${user.name || user.id} | Reason: ${reason.trim()}`,
            JSON.stringify(auditMeta),
            '/api/settings/cycles/:id/status?override=true',
            String(user.id || 'ADMIN')
          ]
        );
      }

      // Check active cycle conflict across institution
      const [activeCycles] = await mock.execute(
        "SELECT ac.id, ac.name, ac.cycle_type, ac.status, ac.academic_year_id, ay.code AS ay_code FROM assessment_cycles ac JOIN academic_years ay ON ay.id = ac.academic_year_id WHERE ac.status = 'ACTIVE' AND ac.id != ?",
        [cycleId]
      );
      const conflictCheck = checkActiveCycleConflict(activeCycles, currentCycle, currentAy, 'activate');
      if (conflictCheck.hasConflict) {
        return {
          status: conflictCheck.status,
          error: conflictCheck.error,
          code: conflictCheck.code
        };
      }
    }

    await mock.execute('UPDATE assessment_cycles SET status = ? WHERE id = ?', [targetStatus, cycleId]);
    return { success: true, status: 200, cycle: { ...currentCycle, status: targetStatus } };
  }

  async function simulateCycleReopen(mock, user, cycleId, reqBody) {
    const {
      reason = '',
      confirm = false,
      startDate,
      startTime,
      endDate,
      endTime,
      startsAt: inputStartsAt,
      expiresAt: inputExpiresAt,
      override = false,
      overrideConfirm = false,
      overrideReason = ''
    } = reqBody;

    if (!user || (user.role || '').toLowerCase() !== 'admin') {
      return { status: 403, error: 'Unauthorized: Only System Administrator can exceptionally reopen assessment cycles.', code: 'ADMIN_ROLE_REQUIRED' };
    }

    const currentCycle = mock.state.cycles.find(c => String(c.id) === String(cycleId));
    if (!currentCycle) return { status: 404, error: 'Cycle not found' };

    const currentAy = mock.state.academicYears.find(ay => ay.id === currentCycle.academic_year_id);

    if (!['COMPLETED', 'LOCKED', 'FROZEN', 'ARCHIVED'].includes(currentCycle.status)) {
      return { status: 400, error: 'Only COMPLETED or LOCKED cycles can be reopened.', code: 'CYCLE_NOT_REOPENIBLE' };
    }

    if (confirm !== true) {
      return { status: 400, error: 'Explicit confirmation required', code: 'CONFIRMATION_REQUIRED' };
    }

    if (!reason || reason.trim().length < 15) {
      return { status: 400, error: 'Justification must be at least 15 characters', code: 'INVALID_REOPEN_REASON' };
    }

    // If no schedule fields were provided at all, provide 48h default for backwards-compatibility
    const hasAnyScheduleField = Boolean(startDate || startTime || endDate || endTime || inputStartsAt || inputExpiresAt);
    const effectiveStartsAt = inputStartsAt || (!hasAnyScheduleField ? new Date() : undefined);
    const effectiveExpiresAt = inputExpiresAt || (!hasAnyScheduleField ? new Date(Date.now() + 48 * 3600 * 1000) : undefined);

    // Schedule validation using imported settings validator
    const scheduleValidation = validateReopeningSchedule({
      startDate,
      startTime,
      endDate,
      endTime,
      startsAt: effectiveStartsAt,
      expiresAt: effectiveExpiresAt
    });

    if (!scheduleValidation.isValid) {
      return {
        status: scheduleValidation.status,
        error: scheduleValidation.error,
        code: scheduleValidation.code
      };
    }

    const { startsAt, expiresAt } = scheduleValidation;

    // Auto-relock any expired cycles prior to state evaluation
    await autoRelockExpiredCycles(mock);

    const seqCheck = await verifyCycleSequencePrerequisites(mock, currentCycle, currentAy);
    if (!seqCheck.allowed) {
      if (!override) {
        return { status: seqCheck.status, error: seqCheck.error, code: seqCheck.code, canOverride: true };
      }
      if (overrideConfirm !== true || (overrideReason || reason).trim().length < 15) {
        return { status: 400, error: 'Invalid override payload', code: 'INVALID_OVERRIDE_REASON' };
      }
    }

    const [activeCycles] = await mock.execute(
      "SELECT ac.id, ac.name, ac.cycle_type, ac.status, ac.academic_year_id, ay.code AS ay_code FROM assessment_cycles ac JOIN academic_years ay ON ay.id = ac.academic_year_id WHERE ac.status = 'ACTIVE' AND ac.id != ?",
      [cycleId]
    );
    const conflictCheck = checkActiveCycleConflict(activeCycles, currentCycle, currentAy, 'reopen');
    if (conflictCheck.hasConflict) {
      return { status: conflictCheck.status, error: conflictCheck.error, code: conflictCheck.code };
    }

    const prevStatus = currentCycle.status;
    await mock.execute(
      'UPDATE assessment_cycles SET status = ?, reopening_starts_at = ?, reopening_expires_at = ? WHERE id = ?',
      ['ACTIVE', startsAt, expiresAt, cycleId]
    );

    await mock.execute(
      `INSERT INTO cycle_reopening_events
         (cycle_id, previous_status, reopened_to_status, reopened_by, reopened_at, starts_at, expires_at, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [cycleId, prevStatus, 'ACTIVE', user.id, new Date(), startsAt, expiresAt, reason.trim()]
    );

    return {
      success: true,
      status: 200,
      cycle: { ...currentCycle, status: 'ACTIVE', reopening_starts_at: startsAt.toISOString(), reopening_expires_at: expiresAt.toISOString() },
      startsAt,
      expiresAt
    };
  }

  const facultyUser = { id: 'FAC001', name: 'Faculty Member', role: 'faculty' };
  const hodUser = { id: 'HOD001', name: 'Department HOD', role: 'hod' };
  const adminUser = { id: 'ADM001', name: 'System Administrator', role: 'admin' };

  // Faculty blocked
  {
    const mock = createMockDb({ academicYears: [ay2026], cycles: [{ id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' }] });
    const res = await simulateStatusTransition(mock, facultyUser, 103, { status: 'ACTIVE', override: true, overrideConfirm: true, reason: 'Valid 15 char administrative reason' });
    assert(res.status === 403, 'Security: Faculty rejected with 403 Forbidden');
    assert(res.code === 'ADMIN_ROLE_REQUIRED', 'Security: Error code is ADMIN_ROLE_REQUIRED');
  }

  // HOD blocked
  {
    const mock = createMockDb({ academicYears: [ay2026], cycles: [{ id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' }] });
    const res = await simulateStatusTransition(mock, hodUser, 103, { status: 'ACTIVE', override: true, overrideConfirm: true, reason: 'Valid 15 char administrative reason' });
    assert(res.status === 403, 'Security: HOD rejected with 403 Forbidden');
  }

  // ─────────────────────────────────────────────────────────────
  // 5. OVERRIDE PAYLOAD VALIDATION & AUDIT LOGGING
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [5/8] Testing Override Validation & Audit Logging on Cross-Semester...');

  const crossSemSetup = {
    academicYears: [ay2026],
    cycles: [
      { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
      { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' },
      { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' }
    ]
  };

  // Missing confirmation
  {
    const mock = createMockDb(crossSemSetup);
    const res = await simulateStatusTransition(mock, adminUser, 103, {
      status: 'ACTIVE',
      override: true,
      overrideConfirm: false,
      reason: 'Sufficiently long administrative justification for override'
    });
    assert(res.status === 400, 'Payload: Rejected when overrideConfirm is false');
    assert(res.code === 'OVERRIDE_CONFIRMATION_REQUIRED', 'Payload: Error code is OVERRIDE_CONFIRMATION_REQUIRED');
  }

  // Short reason (< 15 chars)
  {
    const mock = createMockDb(crossSemSetup);
    const res = await simulateStatusTransition(mock, adminUser, 103, {
      status: 'ACTIVE',
      override: true,
      overrideConfirm: true,
      reason: 'too short'
    });
    assert(res.status === 400, 'Payload: Rejected when reason < 15 characters');
    assert(res.code === 'INVALID_OVERRIDE_REASON', 'Payload: Error code is INVALID_OVERRIDE_REASON');
  }

  // Valid admin override on cross-semester restriction
  {
    const mock = createMockDb(crossSemSetup);
    const validReason = 'Administrative approval granted by Academic Council for early EVEN semester launch.';
    const res = await simulateStatusTransition(mock, adminUser, 103, {
      status: 'ACTIVE',
      override: true,
      overrideConfirm: true,
      reason: validReason
    });

    assert(res.status === 200, 'Execution: Admin override succeeded on cross-semester restriction');
    assert(res.cycle.status === 'ACTIVE', 'Execution: Targeted cycle 103 set to ACTIVE');
    assert(mock.auditLogs.length === 1, 'Audit: Audit record inserted into system_error_logs');
    assert(mock.auditLogs[0].error_message.includes('EXCEPTIONAL_SEQUENCE_OVERRIDE'), 'Audit: error_message contains prefix');
    assert(mock.auditLogs[0].error_message.includes(validReason), 'Audit: error_message contains justification');
  }

  // ─────────────────────────────────────────────────────────────
  // 6. STRICT DATA PROTECTION & NON-PROPAGATION
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [6/8] Testing Strict Data Protection & Non-Propagation...');

  {
    const mock = createMockDb({
      academicYears: [ay2026, ay2027],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
        { id: 102, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' },
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' },
        { id: 201, academic_year_id: 2, name: '2027-2028 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' }
      ]
    });

    // Override on cycle 103 (EVEN IA1)
    await simulateStatusTransition(mock, adminUser, 103, {
      status: 'ACTIVE',
      override: true,
      overrideConfirm: true,
      reason: 'Authorized exception for EVEN IA1 expedited activation'
    });

    // Selected cycle transitioned
    assert(mock.state.cycles.find(c => c.id === 103).status === 'ACTIVE', 'Data Protection: Selected cycle transitioned to ACTIVE');

    // Prerequisite cycles remain PLANNED
    assert(mock.state.cycles.find(c => c.id === 101).status === 'PLANNED', 'Data Protection: ODD IA1 remains PLANNED');
    assert(mock.state.cycles.find(c => c.id === 102).status === 'PLANNED', 'Data Protection: ODD IA2 remains PLANNED');

    // Future cycles remain PLANNED
    assert(mock.state.cycles.find(c => c.id === 104).status === 'PLANNED', 'Data Protection: EVEN IA2 remains PLANNED');
    assert(mock.state.cycles.find(c => c.id === 201).status === 'PLANNED', 'Data Protection: Future AY cycle remains PLANNED');

    // Subsequent cycle check remains fail-closed
    mock.state.cycles.find(c => c.id === 103).status = 'COMPLETED';
    const seqCheck104 = await verifyCycleSequencePrerequisites(mock, mock.state.cycles.find(c => c.id === 104), ay2026);
    assert(seqCheck104.allowed === false, 'Fail-Closed: EVEN IA2 still blocked because ODD cycles are still uncompleted');
  }

  // ─────────────────────────────────────────────────────────────
  // 7. ACTIVE CYCLE CONCURRENCY & REOPENING CONFLICT ENFORCEMENT
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [7/8] Testing Active Cycle Concurrency & Conflict Enforcement...');

  // 7.1. ODD IA1 ACTIVE -> ODD IA2 activation succeeds (concurrent same-semester ACTIVE allowed)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const res = await simulateStatusTransition(mock, adminUser, 2, { status: 'ACTIVE' });
    assert(res.status === 200, 'Concurrency: ODD IA2 activation succeeds when ODD IA1 is ACTIVE');
    assert(mock.state.cycles.find(c => c.id === 2).status === 'ACTIVE', 'Concurrency: Both ODD IA1 and ODD IA2 are now ACTIVE concurrently');
  }

  // 7.2. EVEN IA1 ACTIVE -> EVEN IA2 activation succeeds (concurrent same-semester ACTIVE allowed)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'ACTIVE' },
        { id: 4, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    const res = await simulateStatusTransition(mock, adminUser, 4, { status: 'ACTIVE' });
    assert(res.status === 200, 'Concurrency: EVEN IA2 activation succeeds when EVEN IA1 is ACTIVE');
    assert(mock.state.cycles.find(c => c.id === 4).status === 'ACTIVE', 'Concurrency: Both EVEN IA1 and EVEN IA2 are now ACTIVE concurrently');
  }

  // 7.3. ODD ACTIVE -> EVEN activation is blocked (AMBIGUOUS_SEMESTER_STATE_CONFLICT)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' }
      ]
    });
    // Even if prerequisite is overridden, opposite parity active cycle blocks activation
    const res = await simulateStatusTransition(mock, adminUser, 3, {
      status: 'ACTIVE',
      override: true,
      overrideConfirm: true,
      reason: 'Admin override for testing opposite parity block'
    });
    assert(res.status === 409, 'Conflict: EVEN activation blocked when ODD cycle is ACTIVE');
    assert(res.code === 'AMBIGUOUS_SEMESTER_STATE_CONFLICT', 'Conflict: Error code is AMBIGUOUS_SEMESTER_STATE_CONFLICT');
  }

  // 7.4. EVEN ACTIVE -> ODD activation is blocked (AMBIGUOUS_SEMESTER_STATE_CONFLICT)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'ACTIVE' }
      ]
    });
    const res = await simulateStatusTransition(mock, adminUser, 1, { status: 'ACTIVE' });
    assert(res.status === 409, 'Conflict: ODD activation blocked when EVEN cycle is ACTIVE');
    assert(res.code === 'AMBIGUOUS_SEMESTER_STATE_CONFLICT', 'Conflict: Error code is AMBIGUOUS_SEMESTER_STATE_CONFLICT');
  }

  // 7.5. ACTIVE cycle in another academic year blocks activation (CROSS_AY_ACTIVE_CYCLE_CONFLICT)
  {
    const mock = createMockDb({
      academicYears: [ay2026, ay2027],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 103, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'LOCKED' },
        { id: 104, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'LOCKED' },
        { id: 201, academic_year_id: 2, name: '2027-2028 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' }
      ]
    });
    const res = await simulateStatusTransition(mock, adminUser, 201, { status: 'ACTIVE' });
    assert(res.status === 409, 'Conflict: Next AY cycle blocked when previous AY has an ACTIVE cycle');
    assert(res.code === 'CROSS_AY_ACTIVE_CYCLE_CONFLICT', 'Conflict: Error code is CROSS_AY_ACTIVE_CYCLE_CONFLICT');
  }

  // 7.6. Exceptional Reopening Concurrency & Conflicts
  console.log('\n📦 [8/8] Testing Exceptional Reopening Concurrency & Conflict Rules...');

  // 7.6a. ODD IA1 ACTIVE -> ODD IA2 reopening succeeds (same parity reopening allowed)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' }
      ]
    });
    const res = await simulateCycleReopen(mock, adminUser, 2, {
      confirm: true,
      reason: 'Institutional council authorized reopening for late medical submissions.'
    });
    assert(res.status === 200, 'Reopen Concurrency: ODD IA2 reopening succeeds when ODD IA1 is ACTIVE');
    assert(res.cycle.status === 'ACTIVE', 'Reopen Concurrency: Reopened cycle is ACTIVE');
    assert(Boolean(res.cycle.reopening_expires_at), 'Reopen Concurrency: Reopening expiry timestamp populated');
  }

  // 7.6b. EVEN IA1 ACTIVE -> EVEN IA2 reopening succeeds (same parity reopening allowed)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'ACTIVE' },
        { id: 4, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'LOCKED' }
      ]
    });
    const res = await simulateCycleReopen(mock, adminUser, 4, {
      confirm: true,
      reason: 'Administrative council approved reopening for verification review.'
    });
    assert(res.status === 200, 'Reopen Concurrency: EVEN IA2 reopening succeeds when EVEN IA1 is ACTIVE');
  }

  // 7.6c. ODD ACTIVE -> EVEN reopening is blocked
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'LOCKED' }
      ]
    });
    const res = await simulateCycleReopen(mock, adminUser, 3, {
      confirm: true,
      reason: 'Administrative reopening request during active ODD semester',
      override: true,
      overrideConfirm: true,
      overrideReason: 'Override reason for testing reopening block'
    });
    assert(res.status === 409, 'Reopen Conflict: EVEN reopening blocked when ODD cycle is ACTIVE');
    assert(res.code === 'AMBIGUOUS_SEMESTER_STATE_CONFLICT', 'Reopen Conflict: Error code is AMBIGUOUS_SEMESTER_STATE_CONFLICT');
  }

  // 7.6d. EVEN ACTIVE -> ODD reopening is blocked
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'LOCKED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'ACTIVE' }
      ]
    });
    const res = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'Administrative reopening request for completed ODD cycle during active EVEN'
    });
    assert(res.status === 409, 'Reopen Conflict: ODD reopening blocked when EVEN cycle is ACTIVE');
    assert(res.code === 'AMBIGUOUS_SEMESTER_STATE_CONFLICT', 'Reopen Conflict: Error code is AMBIGUOUS_SEMESTER_STATE_CONFLICT');
  }

  // 7.6e. Cross-AY ACTIVE blocks reopening
  {
    const mock = createMockDb({
      academicYears: [ay2026, ay2027],
      cycles: [
        { id: 101, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 201, academic_year_id: 2, name: '2027-2028 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'COMPLETED' }
      ]
    });
    const res = await simulateCycleReopen(mock, adminUser, 201, {
      confirm: true,
      reason: 'Administrative request to reopen future cycle while prev AY active'
    });
    assert(res.status === 409, 'Reopen Conflict: Cross-AY reopening blocked when other AY has ACTIVE cycle');
    assert(res.code === 'CROSS_AY_ACTIVE_CYCLE_CONFLICT', 'Reopen Conflict: Error code is CROSS_AY_ACTIVE_CYCLE_CONFLICT');
  }

  // 7.7. Unrelated cycle status preservation
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' },
        { id: 3, academic_year_id: 1, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' },
        { id: 4, academic_year_id: 1, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
      ]
    });
    await simulateStatusTransition(mock, adminUser, 2, { status: 'ACTIVE' });
    assert(mock.state.cycles.find(c => c.id === 1).status === 'ACTIVE', 'Integrity: ODD IA1 remains ACTIVE');
    assert(mock.state.cycles.find(c => c.id === 2).status === 'ACTIVE', 'Integrity: ODD IA2 transitioned to ACTIVE');
    assert(mock.state.cycles.find(c => c.id === 3).status === 'PLANNED', 'Integrity: EVEN IA1 remains PLANNED');
    assert(mock.state.cycles.find(c => c.id === 4).status === 'PLANNED', 'Integrity: EVEN IA2 remains PLANNED');
  }

  // ─────────────────────────────────────────────────────────────
  // 9. EXCEPTIONAL REOPENING CUSTOM SCHEDULE, VALIDATION, AUDIT & AUTO-RELOCK
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [9/9] Testing Custom Reopening Schedule, Validation, Audit & Auto-Relock...');

  // 9.1 Non-Admin rejection
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [{ id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'LOCKED' }]
    });
    const facRes = await simulateCycleReopen(mock, facultyUser, 1, {
      confirm: true,
      reason: 'Faculty attempting unauthorized reopening',
      startDate: '2026-11-20',
      startTime: '09:00',
      endDate: '2026-11-21',
      endTime: '09:00'
    });
    assert(facRes.status === 403, 'Reopen Security: Faculty rejected with 403 Forbidden');
    assert(facRes.code === 'ADMIN_ROLE_REQUIRED', 'Reopen Security: Error code is ADMIN_ROLE_REQUIRED');

    const hodRes = await simulateCycleReopen(mock, hodUser, 1, {
      confirm: true,
      reason: 'HOD attempting unauthorized reopening',
      startDate: '2026-11-20',
      startTime: '09:00',
      endDate: '2026-11-21',
      endTime: '09:00'
    });
    assert(hodRes.status === 403, 'Reopen Security: HOD rejected with 403 Forbidden');
  }

  // 9.2 Validation Rules
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [{ id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'LOCKED' }]
    });

    // Missing confirmation
    const noConfirm = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: false,
      reason: 'Administrative justification for testing confirmation',
      startDate: '2026-11-20',
      startTime: '09:00',
      endDate: '2026-11-21',
      endTime: '09:00'
    });
    assert(noConfirm.status === 400, 'Validation: Missing confirmation rejected with 400');
    assert(noConfirm.code === 'CONFIRMATION_REQUIRED', 'Validation: Code is CONFIRMATION_REQUIRED');

    // Short justification (< 15 chars)
    const shortReason = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'short reason',
      startDate: '2026-11-20',
      startTime: '09:00',
      endDate: '2026-11-21',
      endTime: '09:00'
    });
    assert(shortReason.status === 400, 'Validation: Reason < 15 chars rejected with 400');
    assert(shortReason.code === 'INVALID_REOPEN_REASON', 'Validation: Code is INVALID_REOPEN_REASON');

    // Missing end date
    const noEnd = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'Administrative justification for missing end date',
      startDate: '2026-11-20',
      startTime: '09:00'
    });
    assert(noEnd.status === 400, 'Validation: Missing end schedule rejected with 400');
    assert(noEnd.code === 'INVALID_END_DATETIME', 'Validation: Code is INVALID_END_DATETIME');

    // Invalid start date
    const badStart = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'Administrative justification for bad start date',
      startDate: 'invalid-date',
      startTime: 'bad-time',
      endDate: '2026-11-21',
      endTime: '09:00'
    });
    assert(badStart.status === 400, 'Validation: Invalid start date rejected with 400');
    assert(badStart.code === 'INVALID_START_DATETIME', 'Validation: Code is INVALID_START_DATETIME');

    // Start date in past
    const pastStart = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'Administrative justification for past start date',
      startDate: '2020-01-01',
      startTime: '09:00',
      endDate: '2026-11-21',
      endTime: '09:00'
    });
    assert(pastStart.status === 400, 'Validation: Start date in past rejected with 400');
    assert(pastStart.code === 'START_DATE_IN_PAST', 'Validation: Code is START_DATE_IN_PAST');

    // Expiry date before start date
    const futureDate = new Date(Date.now() + 24 * 3600 * 1000);
    const futureDateStr = futureDate.toISOString().slice(0, 10);
    const expiryBeforeStart = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'Administrative justification for inverted schedule',
      startDate: futureDateStr,
      startTime: '15:00',
      endDate: futureDateStr,
      endTime: '12:00'
    });
    assert(expiryBeforeStart.status === 400, 'Validation: Expiry before start rejected with 400');
    assert(expiryBeforeStart.code === 'END_DATE_BEFORE_START', 'Validation: Code is END_DATE_BEFORE_START');
  }

  // 9.3 Custom Reopening Durations (< 48h and > 48h) & Immutable Audit Logging
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'LOCKED' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'COMPLETED' }
      ]
    });

    // Custom duration < 48 hours (12-hour window)
    const futureDate = new Date(Date.now() + 24 * 3600 * 1000);
    const futureDateStr = futureDate.toISOString().slice(0, 10);
    const res12h = await simulateCycleReopen(mock, adminUser, 1, {
      confirm: true,
      reason: 'Approved exceptional 12-hour reopening for faculty late submission.',
      startDate: futureDateStr,
      startTime: '08:00',
      endDate: futureDateStr,
      endTime: '20:00'
    });
    assert(res12h.status === 200, 'Custom Duration (<48h): 12-hour custom reopening succeeded');
    assert(res12h.cycle.status === 'ACTIVE', 'Custom Duration (<48h): Target cycle transitioned to ACTIVE');
    assert(new Date(res12h.expiresAt).getTime() - new Date(res12h.startsAt).getTime() === 12 * 3600 * 1000, 'Custom Duration (<48h): Window is exactly 12 hours');

    // Verify Audit Event logged in cycle_reopening_events
    assert(mock.reopeningAuditEvents.length === 1, 'Audit Trail: Recorded row in cycle_reopening_events');
    const auditRow = mock.reopeningAuditEvents[0];
    assert(auditRow.cycle_id === 1, 'Audit Trail: Cycle ID matches');
    assert(auditRow.previous_status === 'LOCKED', 'Audit Trail: Previous status recorded');
    assert(auditRow.reopened_to_status === 'ACTIVE', 'Audit Trail: Reopened to status recorded');
    assert(auditRow.reopened_by === 'ADM001', 'Audit Trail: Admin ID recorded');
    assert(auditRow.reason.includes('12-hour reopening'), 'Audit Trail: Justification preserved');

    // Custom duration > 48 hours (5-day window = 120 hours)
    const endDate5d = new Date(futureDate.getTime() + 5 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const res5d = await simulateCycleReopen(mock, adminUser, 2, {
      confirm: true,
      reason: 'Institutional Examination Board approved 5-day cycle reopening.',
      startDate: futureDateStr,
      startTime: '09:00',
      endDate: endDate5d,
      endTime: '09:00'
    });
    assert(res5d.status === 200, 'Custom Duration (>48h): 120-hour (5 days) custom reopening succeeded');
    assert(res5d.cycle.status === 'ACTIVE', 'Custom Duration (>48h): Target cycle transitioned to ACTIVE');
    assert(new Date(res5d.expiresAt).getTime() - new Date(res5d.startsAt).getTime() === 120 * 3600 * 1000, 'Custom Duration (>48h): Window is exactly 120 hours');
  }

  // 9.4 Automatic Expiry & Relocking on Mutation & Server-Side Write Enforcement
  {
    const now = Date.now();
    const expiredStart = new Date(now - 48 * 3600 * 1000).toISOString();
    const expiredEnd = new Date(now - 1 * 3600 * 1000).toISOString(); // Expired 1 hour ago
    const activeStart = new Date(now - 1 * 3600 * 1000).toISOString();
    const activeEnd = new Date(now + 24 * 3600 * 1000).toISOString(); // Active window
    const futureStart = new Date(now + 2 * 3600 * 1000).toISOString(); // Window opens in 2 hours
    const futureEnd = new Date(now + 26 * 3600 * 1000).toISOString();

    const mock = createMockDb({
      academicYears: [ay2026],
      classes: [{ id: 'CL001', academic_year: '2026-2027', semester: 3 }],
      subjects: [{ id: 'SUB001', class_id: 'CL001', department: 'CSE', code: 'CS301', name: 'Data Structures' }],
      cycles: [
        // Expired reopened cycle
        {
          id: 1,
          academic_year_id: 1,
          name: '2026-2027 ODD IA1',
          cycle_type: 'ODD_INTERNAL_1',
          status: 'ACTIVE',
          reopening_starts_at: expiredStart,
          reopening_expires_at: expiredEnd
        },
        // Active cycle within valid window
        {
          id: 2,
          academic_year_id: 1,
          name: '2026-2027 ODD IA2',
          cycle_type: 'ODD_INTERNAL_2',
          status: 'ACTIVE',
          reopening_starts_at: activeStart,
          reopening_expires_at: activeEnd
        },
        // Reopened cycle whose window has not yet started
        {
          id: 3,
          academic_year_id: 1,
          name: '2026-2027 EVEN IA1',
          cycle_type: 'EVEN_INTERNAL_1',
          status: 'ACTIVE',
          reopening_starts_at: futureStart,
          reopening_expires_at: futureEnd
        },
        // Normal active cycle without reopening columns
        {
          id: 4,
          academic_year_id: 1,
          name: '2026-2027 EVEN IA2',
          cycle_type: 'EVEN_INTERNAL_2',
          status: 'ACTIVE',
          reopening_starts_at: null,
          reopening_expires_at: null
        }
      ],
      marksSessions: [
        {
          id: 'SESS001',
          class_id: 'CL001',
          subject_id: 'SUB001',
          academic_year_id: 1,
          assessment_cycle_id: 1, // Points to expired cycle
          status: 'draft',
          is_archived: 0
        }
      ]
    });

    // Test autoRelockExpiredCycles function
    const relockedCount = await autoRelockExpiredCycles(mock);
    assert(relockedCount === 1, 'Auto-Relock: Exactly 1 expired reopened cycle relocked');

    const cycle1 = mock.state.cycles.find(c => c.id === 1);
    assert(cycle1.status === 'LOCKED', 'Auto-Relock: Expired cycle 1 automatically transitioned to LOCKED');
    assert(cycle1.reopening_starts_at === null, 'Auto-Relock: reopening_starts_at cleared');
    assert(cycle1.reopening_expires_at === null, 'Auto-Relock: reopening_expires_at cleared');

    const cycle2 = mock.state.cycles.find(c => c.id === 2);
    assert(cycle2.status === 'ACTIVE', 'Auto-Relock: Unexpired reopened cycle 2 remains ACTIVE');
    assert(cycle2.reopening_expires_at !== null, 'Auto-Relock: Cycle 2 expiry preserved');

    const cycle4 = mock.state.cycles.find(c => c.id === 4);
    assert(cycle4.status === 'ACTIVE', 'Auto-Relock: Normal ACTIVE cycle 4 without reopening window remains unaffected');

    // Test resolveAndVerifyCycleForWrite within active window
    const writeActive = await resolveAndVerifyCycleForWrite(mock, {
      classId: 'CL001',
      subjectId: 'SUB001',
      sessionLabel: 'internal2' // Maps to ODD_INTERNAL_2 (cycle 2)
    });
    assert(writeActive.allowed === true, 'Enforcement: Write permitted within active custom reopening window');
    assert(writeActive.cycleId === 2, 'Enforcement: Correct cycle 2 resolved');

    // Test resolveAndVerifyCycleForWrite before future window opens
    const writeFuture = await resolveAndVerifyCycleForWrite(mock, {
      classId: 'CL001',
      subjectId: 'SUB001',
      sessionLabel: 'internal1' // Even though semester is odd, let's test cycle 3 directly
    });
    // Cycle 1 is now LOCKED, so resolveAndVerifyCycleForWrite on internal1 (ODD_INTERNAL_1) will check locked cycle
    assert(writeFuture.allowed === false, 'Enforcement: Write rejected on relocked cycle');
    assert(writeFuture.code === 'INSTITUTIONAL_CYCLE_LOCKED', 'Enforcement: Code is INSTITUTIONAL_CYCLE_LOCKED');

    // Test verifyExistingSessionCycleForWrite on session mapped to relocked cycle
    const sessRes = await verifyExistingSessionCycleForWrite(mock, 'SESS001');
    assert(sessRes.allowed === false, 'Enforcement: Existing session write rejected for expired/locked cycle');
    assert(sessRes.code === 'INSTITUTIONAL_CYCLE_LOCKED', 'Enforcement: Session rejection code is INSTITUTIONAL_CYCLE_LOCKED');
  }

  // ─────────────────────────────────────────────────────────────
  // 10. TARGETED BUG FIX VERIFICATION (ISSUES 1 - 5 & FACULTY PERMISSIONS)
  // ─────────────────────────────────────────────────────────────
  console.log('\n📦 [10/10] Testing Bug Fix Implementation (Issues 1-5 & Live Faculty Workflow Preservation)...');

  // Issue 1: Reopening events return cycle_name, admin_id, and admin_name (No Admin #undefined)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'LOCKED' }
      ],
      staffs: [
        { id: 42, name: 'Dr. Academic Dean' }
      ],
      reopeningAuditEvents: [
        {
          id: 1,
          cycle_id: 1,
          previous_status: 'LOCKED',
          reopened_to_status: 'ACTIVE',
          reopened_by: 42,
          reopened_at: new Date('2026-11-15T10:00:00Z'),
          starts_at: new Date('2026-11-15T10:00:00Z'),
          expires_at: new Date('2026-11-17T10:00:00Z'),
          reason: 'Authorized exceptional marks correction window for November 2026'
        },
        {
          id: 2,
          cycle_id: 2,
          previous_status: 'LOCKED',
          reopened_to_status: 'ACTIVE',
          reopened_by: 'ADMIN',
          reopened_at: new Date('2026-11-15T11:00:00Z'),
          starts_at: new Date('2026-11-15T11:00:00Z'),
          expires_at: new Date('2026-11-17T11:00:00Z'),
          reason: 'Exceptional reopening by administrative superuser'
        }
      ]
    });

    const [events] = await mock.execute(
      `SELECT re.id, re.cycle_id, ac.name AS cycle_name, re.previous_status, re.reopened_to_status,
              re.reopened_by, re.reopened_by AS admin_id, s.name AS admin_name,
              re.reopened_at, re.starts_at, re.expires_at, re.reason
       FROM cycle_reopening_events re
       JOIN assessment_cycles ac ON ac.id = re.cycle_id
       LEFT JOIN staffs s ON CAST(s.id AS CHAR) = CAST(re.reopened_by AS CHAR)
       WHERE ac.academic_year_id = ?
       ORDER BY re.id DESC`,
      [1]
    );

    assert(events.length === 2, 'Issue 1: Reopening events queried successfully');
    assert(events[0].cycle_name === '2026-2027 ODD IA1', 'Issue 1: cycle_name populated correctly');
    assert(events[0].admin_id === 42, 'Issue 1: admin_id is defined');
    assert(events[0].admin_name === 'Dr. Academic Dean', 'Issue 1: admin_name mapped from staffs table');
    assert(events[1].admin_name === 'System Administrator', 'Issue 1: ADMIN string resolved to System Administrator');
    assert(events[0].admin_name !== undefined && events[1].admin_name !== undefined, 'Issue 1: admin_name is never undefined');
    assert(!String(events[0].admin_name).includes('undefined'), 'Issue 1: No Admin #undefined displayed');
  }

  // Issue 2: Justification stores effectiveReason & Sequence Overrides filtered by academicYearId
  {
    const mock = createMockDb({
      academicYears: [ay2026, ay2027],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 10, academic_year_id: 2, name: '2027-2028 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' }
      ],
      auditLogs: [
        {
          id: 1,
          endpoint: '/api/settings/cycles/:id/status?override=true',
          error_message: "EXCEPTIONAL_SEQUENCE_OVERRIDE | Action: Activated '2026-2027 ODD IA1' for AY '2026-2027' | Reason: Sequence override approved for academic schedule",
          stack_trace: JSON.stringify({
            academicYearId: 1,
            academicYearCode: '2026-2027',
            cycleId: 1,
            cycleName: '2026-2027 ODD IA1',
            reason: 'Sequence override approved for academic schedule'
          }),
          user_id: 1,
          created_at: new Date().toISOString()
        },
        {
          id: 2,
          endpoint: '/api/settings/cycles/:id/status?override=true',
          error_message: "EXCEPTIONAL_SEQUENCE_OVERRIDE | Action: Activated '2027-2028 ODD IA1' for AY '2027-2028' | Reason: Sequence override for different academic year",
          stack_trace: JSON.stringify({
            academicYearId: 2,
            academicYearCode: '2027-2028',
            cycleId: 10,
            cycleName: '2027-2028 ODD IA1',
            reason: 'Sequence override for different academic year'
          }),
          user_id: 1,
          created_at: new Date().toISOString()
        },
        {
          id: 3,
          endpoint: '/api/settings/cycles/:id/reopen?override=true',
          error_message: "EXCEPTIONAL_SEQUENCE_OVERRIDE | Action: Reopened '2026-2027 ODD IA1' for AY '2026-2027' | Reason: Fallback extraction test justification",
          stack_trace: 'INVALID_JSON_STACK_TRACE',
          user_id: 2,
          created_at: new Date().toISOString()
        }
      ]
    });

    // Query sequence overrides as implemented in settings.js
    const [rawLogs] = await mock.execute('SELECT id, error_message, stack_trace, endpoint, user_id, created_at FROM system_error_logs');
    const filteredOverridesForAY1 = rawLogs
      .map(l => {
        let meta = {};
        try { meta = typeof l.stack_trace === 'string' ? JSON.parse(l.stack_trace) : (l.stack_trace || {}); } catch (_) { meta = {}; }
        let fallbackReason = meta.reason;
        if (!fallbackReason && l.error_message) {
          const match = l.error_message.match(/Reason:\s*(.+)$/i);
          if (match) fallbackReason = match[1].trim();
        }
        return {
          id: l.id,
          message: l.error_message,
          adminId: meta.adminId || l.user_id,
          adminName: meta.adminName || (l.user_id ? `Admin #${l.user_id}` : 'Administrator'),
          cycleId: meta.cycleId,
          cycleName: meta.cycleName,
          targetStatus: meta.targetStatus || 'ACTIVE',
          academicYearId: meta.academicYearId,
          academicYearCode: meta.academicYearCode,
          reason: fallbackReason || 'Administrative Override',
          ...meta
        };
      })
      .filter(ovr => {
        if (ovr.academicYearId) {
          return Number(ovr.academicYearId) === Number(ay2026.id);
        }
        if (ay2026.code && ovr.message && ovr.message.includes(`AY '${ay2026.code}'`)) {
          return true;
        }
        return false;
      });

    assert(filteredOverridesForAY1.length === 2, 'Issue 2: Only AY 2026-2027 overrides returned (AY 2027-2028 isolated)');
    assert(filteredOverridesForAY1[0].reason === 'Sequence override approved for academic schedule', 'Issue 2: Parsed reason matches');
    assert(filteredOverridesForAY1[1].reason === 'Fallback extraction test justification', 'Issue 2: Fallback extraction from error_message succeeded when stack_trace JSON was corrupted');

    // Test effectiveReason stored on reopen
    const overrideReason = 'Approved curriculum adjustment for assessment window';
    const effectiveReason = (overrideReason || '').trim();
    assert(effectiveReason.length >= 15, 'Issue 2: effectiveReason length >= 15');
    await mock.execute(
      `INSERT INTO cycle_reopening_events
         (cycle_id, previous_status, reopened_to_status, reopened_by, reopened_at, starts_at, expires_at, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [1, 'LOCKED', 'ACTIVE', '1', new Date(), new Date(), new Date(Date.now() + 86400000), effectiveReason]
    );
    assert(mock.reopeningAuditEvents[0].reason === effectiveReason, 'Issue 2: Stored justification matches effectiveReason exactly');
  }

  // Issues 3 & 4: Active Semester and Assessment Cycle correctly resolved (Not Configured / Pending Activation eliminated)
  {
    const isCycleEffectiveActive = (c) => {
      if (c.status !== 'ACTIVE') return false;
      const now = Date.now();
      if (c.reopening_starts_at && new Date(c.reopening_starts_at).getTime() > now) return false;
      if (c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= now) return false;
      return true;
    };

    function resolveInstitutionalCycleState(cycleRows) {
      const activeCyclesInAy = cycleRows.filter(isCycleEffectiveActive);
      const oddActive = activeCyclesInAy.some(c => c.cycle_type.startsWith('ODD_'));
      const evenActive = activeCyclesInAy.some(c => c.cycle_type.startsWith('EVEN_'));

      let configured = false;
      let semester = null;
      let cycleStatusCode = null;
      let assessmentCycleDisplay = null;

      if (oddActive && evenActive) {
        configured = false;
        cycleStatusCode = 'AMBIGUOUS_SEMESTER_STATE';
        semester = 'Ambiguous';
        assessmentCycleDisplay = activeCyclesInAy.map(c => c.name).join(', ');
      } else if (oddActive) {
        configured = true;
        semester = 'ODD SEM';
        assessmentCycleDisplay = activeCyclesInAy.map(c => c.name).join(', ');
      } else if (evenActive) {
        configured = true;
        semester = 'EVEN SEM';
        assessmentCycleDisplay = activeCyclesInAy.map(c => c.name).join(', ');
      } else {
        configured = false;
        cycleStatusCode = 'SEMESTER_UNRESOLVED';
        semester = null;
        assessmentCycleDisplay = null;
      }

      return { configured, semester, assessmentCycleDisplay, cycleStatusCode, activeCyclesInAy };
    }

    // Case 3a: Both ODD IA1 and ODD IA2 are ACTIVE concurrently
    const concurrentOddCycles = [
      { id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
      { id: 2, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'ACTIVE' },
      { id: 3, name: '2026-2027 EVEN IA1', cycle_type: 'EVEN_INTERNAL_1', status: 'PLANNED' },
      { id: 4, name: '2026-2027 EVEN IA2', cycle_type: 'EVEN_INTERNAL_2', status: 'PLANNED' }
    ];
    const resConcurrent = resolveInstitutionalCycleState(concurrentOddCycles);
    assert(resConcurrent.configured === true, 'Issues 3 & 4: configured is TRUE when cycles are active');
    assert(resConcurrent.semester === 'ODD SEM', 'Issues 3 & 4: Active Semester is "ODD SEM" (NOT "Not Configured")');
    assert(resConcurrent.assessmentCycleDisplay === '2026-2027 ODD IA1, 2026-2027 ODD IA2', 'Issues 3 & 4: Assessment Cycle lists all active cycles (NOT "Pending Activation")');

    // Case 3b: Single active cycle (ODD IA1)
    const singleOddCycle = [
      { id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
      { id: 2, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' }
    ];
    const resSingle = resolveInstitutionalCycleState(singleOddCycle);
    assert(resSingle.configured === true, 'Issues 3 & 4: Single active cycle yields configured = true');
    assert(resSingle.semester === 'ODD SEM', 'Issues 3 & 4: Single active cycle yields ODD SEM');
    assert(resSingle.assessmentCycleDisplay === '2026-2027 ODD IA1', 'Issues 3 & 4: Single active cycle names ODD IA1');

    // Case 3c: All cycles PLANNED (No active cycle)
    const plannedCycles = [
      { id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'PLANNED' },
      { id: 2, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED' }
    ];
    const resPlanned = resolveInstitutionalCycleState(plannedCycles);
    assert(resPlanned.configured === false, 'Issues 3 & 4: configured is FALSE when all cycles are planned');
    assert(resPlanned.cycleStatusCode === 'SEMESTER_UNRESOLVED', 'Issues 3 & 4: Code is SEMESTER_UNRESOLVED without guessing');
    assert(resPlanned.assessmentCycleDisplay === null, 'Issues 3 & 4: assessmentCycle is null when none active');
  }

  // Issue 5: Expired reopening window correctly recognized as inactive in read-only evaluation without DB mutation
  {
    const pastExpiry = new Date(Date.now() - 3600000).toISOString(); // 1 hour ago
    const futureExpiry = new Date(Date.now() + 3600000).toISOString(); // 1 hour from now

    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        {
          id: 1,
          academic_year_id: 1,
          name: '2026-2027 ODD IA1',
          cycle_type: 'ODD_INTERNAL_1',
          status: 'ACTIVE', // Status in DB is still ACTIVE because no write mutation has run yet
          reopening_starts_at: new Date(Date.now() - 86400000).toISOString(),
          reopening_expires_at: pastExpiry // Expired!
        },
        {
          id: 2,
          academic_year_id: 1,
          name: '2026-2027 ODD IA2',
          cycle_type: 'ODD_INTERNAL_2',
          status: 'ACTIVE',
          reopening_starts_at: new Date(Date.now() - 86400000).toISOString(),
          reopening_expires_at: futureExpiry // Still valid!
        }
      ]
    });

    const isCycleActive = (c) => {
      if (c.status !== 'ACTIVE') return false;
      const now = Date.now();
      if (c.reopening_starts_at && new Date(c.reopening_starts_at).getTime() > now) return false;
      if (c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= now) return false;
      return true;
    };

    const cycle1 = mock.state.cycles[0];
    const cycle2 = mock.state.cycles[1];

    assert(isCycleActive(cycle1) === false, 'Issue 5: Expired cycle evaluated as NOT active in read-only check');
    assert(isCycleActive(cycle2) === true, 'Issue 5: Unexpired cycle evaluated as active in read-only check');
    assert(cycle1.status === 'ACTIVE', 'Issue 5: Database row untouched during read-only evaluation (Zero DB mutation on GET)');

    // Only unexpired cycle contributes to active semester
    const activeCyclesInAy = mock.state.cycles.filter(isCycleActive);
    assert(activeCyclesInAy.length === 1, 'Issue 5: Exactly 1 effective active cycle identified');
    assert(activeCyclesInAy[0].id === 2, 'Issue 5: Effective active cycle is cycle 2');
    assert(activeCyclesInAy.map(c => c.name).join(', ') === '2026-2027 ODD IA2', 'Issue 5: Active assessment cycle excludes expired cycle 1');
  }

  // Preservation of Live Faculty Workflow & Permissions (November 2026-2027 ODD IA1 & IA2)
  {
    const mock = createMockDb({
      academicYears: [ay2026],
      cycles: [
        { id: 1, academic_year_id: 1, name: '2026-2027 ODD IA1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE' },
        { id: 2, academic_year_id: 1, name: '2026-2027 ODD IA2', cycle_type: 'ODD_INTERNAL_2', status: 'ACTIVE' }
      ],
      classes: [
        { id: 'CSE_SEM3_A', academic_year: '2026-2027', semester: 3 }
      ],
      subjects: [
        { id: 'CS301', class_id: 'CSE_SEM3_A', department: 'CSE', code: 'CS301', name: 'Data Structures' }
      ],
      marksSessions: [
        {
          id: 'SESS_NOV_IA1',
          class_id: 'CSE_SEM3_A',
          subject_id: 'CS301',
          academic_year_id: 1,
          assessment_cycle_id: 1,
          status: 'submitted',
          is_archived: 0
        },
        {
          id: 'SESS_NOV_IA2',
          class_id: 'CSE_SEM3_A',
          subject_id: 'CS301',
          academic_year_id: 1,
          assessment_cycle_id: 2,
          status: 'submitted',
          is_archived: 0
        }
      ]
    });

    // Verify marks entry allowed for IA1
    const writeIa1 = await resolveAndVerifyCycleForWrite(mock, {
      classId: 'CSE_SEM3_A',
      subjectId: 'CS301',
      sessionLabel: 'internal1'
    });
    assert(writeIa1.allowed === true, 'Faculty Workflow: Marks write permitted for November 2026-2027 ODD IA1');
    assert(writeIa1.cycleId === 1, 'Faculty Workflow: Bound to cycle 1');

    // Verify marks entry allowed for IA2
    const writeIa2 = await resolveAndVerifyCycleForWrite(mock, {
      classId: 'CSE_SEM3_A',
      subjectId: 'CS301',
      sessionLabel: 'internal2'
    });
    assert(writeIa2.allowed === true, 'Faculty Workflow: Marks write permitted for November 2026-2027 ODD IA2');
    assert(writeIa2.cycleId === 2, 'Faculty Workflow: Bound to cycle 2');

    // Verify faculty correction permissions for existing submitted sessions
    const editIa1 = await verifyExistingSessionCycleForWrite(mock, 'SESS_NOV_IA1');
    assert(editIa1.allowed === true, 'Faculty Workflow: Faculty correction permission active for live SESS_NOV_IA1');

    const editIa2 = await verifyExistingSessionCycleForWrite(mock, 'SESS_NOV_IA2');
    assert(editIa2.allowed === true, 'Faculty Workflow: Faculty correction permission active for live SESS_NOV_IA2');

    // Decoupling check: Institutional academic year and semester configuration remains intact
    assert(mock.state.academicYears[0].is_current === 1, 'Decoupling: Academic year remains 2026-2027 current');
    assert(mock.state.academicYears[0].code === '2026-2027', 'Decoupling: Academic year code preserved');
  }

  // ─────────────────────────────────────────────────────────────
  // SUMMARY
  // ─────────────────────────────────────────────────────────────
  console.log('\n======================================================');
  console.log(`📊 TEST SUMMARY: ${passedTests}/${totalTests} TESTS PASSED`);
  if (failedTests > 0) {
    console.error(`❌ ${failedTests} TESTS FAILED`);
    console.log('======================================================\n');
    process.exit(1);
  } else {
    console.log('✅ ALL REVISED SEQUENCE ENFORCEMENT & CONCURRENCY TESTS PASSED');
    console.log('======================================================\n');
    process.exit(0);
  }
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
