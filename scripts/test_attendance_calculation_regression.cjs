/**
 * test_attendance_calculation_regression.cjs
 * Comprehensive regression suite for independent IA1 & IA2 attendance mark calculation
 * across frontend (src/utils/attendanceCalculator.js) and backend (server/routes/marks.js).
 *
 * 100% isolated in-memory mock fixtures; zero live DB connection.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('../server/node_modules/express');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_test_auth_secret_minimum_32_characters_for_isolation_key!';

const dotenv = require('../server/node_modules/dotenv');
dotenv.config = () => ({ parsed: {} });

const mysql = require('../server/node_modules/mysql2/promise');
mysql.createPool = () => {
  throw new Error('Live database pool disabled for isolated test execution');
};

const origConsoleError = console.error;
console.error = () => {};

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error = origConsoleError;
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error = origConsoleError;
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

function makeRequest(server, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const opts = {
      hostname: '127.0.0.1',
      port: addr.port,
      path: reqPath,
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(data);
        } catch {
          parsed = data;
        }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

(async () => {
  const calc = await import('../src/utils/attendanceCalculator.js');
  const {
    calculateAttendanceMark,
    computeAttendancePercentage,
    computeStudentAttendanceMark,
    resolveAttendanceMark,
  } = calc;

  console.log('\n=== Suite 1: Frontend Canonical Attendance Calculation (IA1 & IA2 Independent) ===');

  const cases = [
    [20, 20, 100, 5],
    [19, 20, 95, 5],
    [18, 20, 90, 3],
    [17, 20, 85, 2],
    [16, 20, 80, 1],
    [15, 20, 75, 0],
    [18, 19, 95, 5], // 18/19 = 94.7368% -> rounds to 95% -> 5
    [17, 19, 89, 2], // 17/19 = 89.4737% -> rounds to 89% -> 2
    [16, 19, 84, 1], // 16/19 = 84.2105% -> rounds to 84% -> 1
    [15, 19, 79, 0], // 15/19 = 78.9474% -> rounds to 79% -> 0
    [0, 20, 0, 0],
    [25, 20, 100, 5], // Capped at 100%
    [-5, 20, 0, 0],   // Negative attendance handled safely
  ];

  for (const [attd, total, expectedPct, expectedMark] of cases) {
    test(`IA1: ${attd}/${total} -> ${expectedPct}% -> ${expectedMark} marks`, () => {
      const pct = computeAttendancePercentage({ rawHours: attd, totalHours: total, assessmentMode: 'internal1', int1Hours: total });
      assert.strictEqual(pct, expectedPct);
      assert.strictEqual(calculateAttendanceMark(pct), expectedMark);
      assert.strictEqual(resolveAttendanceMark('S1', { attendanceData: { S1: attd }, totalHours: total, assessmentMode: 'internal1', int1Hours: total }), expectedMark);
    });

    test(`IA2: ${attd}/${total} -> ${expectedPct}% -> ${expectedMark} marks`, () => {
      const pct = computeAttendancePercentage({ rawHours: attd, totalHours: total, assessmentMode: 'internal2', int2Hours: total });
      assert.strictEqual(pct, expectedPct);
      assert.strictEqual(calculateAttendanceMark(pct), expectedMark);
      assert.strictEqual(resolveAttendanceMark('S1', { attendanceData: { S1: attd }, totalHours: total, assessmentMode: 'internal2', int2Hours: total }), expectedMark);
    });
  }

  test('IA1 data (30/30 or 10/30) does NOT influence IA2 marks', () => {
    const int1AttendanceData = { S_A: 30, S_B: 10, S_C: 30, S_D: 12 };
    const attendanceData = { S_A: 20, S_B: 20, S_C: 18, S_D: 18 };
    const opts = { attendanceData, int1AttendanceData, totalHours: 20, int1Hours: 30, int2Hours: 20, assessmentMode: 'internal2' };
    assert.strictEqual(resolveAttendanceMark('S_A', opts), 5);
    assert.strictEqual(resolveAttendanceMark('S_B', opts), 5);
    assert.strictEqual(resolveAttendanceMark('S_C', opts), 3);
    assert.strictEqual(resolveAttendanceMark('S_D', opts), 3);
  });

  test('IA2 data does NOT influence IA1 marks', () => {
    assert.strictEqual(
      resolveAttendanceMark('S1', { attendanceData: { S1: 27 }, totalHours: 30, int1Hours: 30, int2Hours: 20, assessmentMode: 'internal1' }),
      3
    );
  });

  test('Explicit zero prescribed hours is NOT silently converted to 30 and returns 0 safely', () => {
    assert.strictEqual(computeAttendancePercentage({ rawHours: 10, totalHours: 30, int1Hours: 0, assessmentMode: 'internal1' }), 0);
    assert.strictEqual(computeAttendancePercentage({ rawHours: 10, totalHours: 30, int2Hours: 0, assessmentMode: 'internal2' }), 0);
    assert.strictEqual(computeStudentAttendanceMark({ rawHours: 10, totalHours: 0, int2Hours: 0, assessmentMode: 'internal2' }), 0);
  });

  test('Missing attendance data handled safely & preserves fallback when hours absent', () => {
    assert.strictEqual(resolveAttendanceMark('S_MISSING', { attendanceData: {}, totalHours: 20, assessmentMode: 'internal2' }), 0);
    assert.strictEqual(resolveAttendanceMark('S_SAVED', { attendanceData: {}, attendanceMarks: { S_SAVED: 3 }, totalHours: 20, assessmentMode: 'internal2' }), 3);
  });

  console.log('\n=== Suite 2: PDF & Excel Report Generators Reuse Canonical Attendance Logic ===');

  test('pdfReportGenerator.js and excelReportGenerator.js use calculateAttendanceMark & resolveAttendanceMark without stale 4-mark fallback', () => {
    const pdfSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/pdfReportGenerator.js'), 'utf8');
    const xlsSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/excelReportGenerator.js'), 'utf8');
    assert.ok(pdfSrc.includes('calculateAttendanceMark'));
    assert.ok(xlsSrc.includes('calculateAttendanceMark'));
    assert.ok(!pdfSrc.includes('else if (pct >= 90) attMark = 4'));
    assert.ok(!xlsSrc.includes('else if (pct >= 90) attMark = 4'));
  });

  console.log('\n=== Suite 3: Backend GET & SAVE Parity + Security (server/routes/marks.js) ===');

  const dbMod = await import('../server/db.js');
  const db = dbMod.default;
  const authMod = await import('../server/routes/auth.js');
  const marksRouter = (await import('../server/routes/marks.js')).default;

  const savedAttendanceRows = [];
  let getDbWriteAttempted = false;

  const mockSessions = {
    IA2_STALE: {
      id: 'IA2_STALE',
      subject_id: 'SUB_EC25C17',
      class_id: 'CL_MECH',
      session_label: 'internal2',
      subject_type: 'Theory',
      status: 'locked',
      total_hours: 20,
      int1_hours: 30,
      int2_hours: 20,
    },
    PURE_LAB_1: {
      id: 'PURE_LAB_1',
      subject_id: 'SUB_LAB',
      class_id: 'CL_MECH',
      session_label: 'internal1',
      subject_type: 'Practical',
      status: 'locked',
      total_hours: 45,
    },
    IA1_NULL_DENOM: {
      id: 'IA1_NULL_DENOM',
      subject_id: 'SUB_EC25C17',
      class_id: 'CL_MECH',
      session_label: 'internal1',
      subject_type: 'Theory',
      status: 'locked',
      total_hours: null,
      sub_int1_hours: 25,
      sub_int2_hours: 20,
    },
    IA2_NULL_DENOM: {
      id: 'IA2_NULL_DENOM',
      subject_id: 'SUB_EC25C17',
      class_id: 'CL_MECH',
      session_label: 'internal2',
      subject_type: 'Theory',
      status: 'locked',
      total_hours: null,
      sub_int1_hours: 25,
      sub_int2_hours: 20,
    },
    IA2_ZERO_DENOM: {
      id: 'IA2_ZERO_DENOM',
      subject_id: 'SUB_EC25C17',
      class_id: 'CL_MECH',
      session_label: 'internal2',
      subject_type: 'Theory',
      status: 'locked',
      total_hours: 0,
      sub_int1_hours: 25,
      sub_int2_hours: 20,
    },
  };

  const mockConn = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, params = []) => {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      if (q.includes('INFORMATION_SCHEMA.COLUMNS')) {
        return [[
          { COLUMN_NAME: 'exam_date' },
          { COLUMN_NAME: 'total_hours' },
          { COLUMN_NAME: 'internal2_total_hours' },
        ]];
      }
      if (q.includes('FROM subjects WHERE id = ?')) {
        return [[{
          id: 'SUB_EC25C17',
          code: 'EC25C17',
          name: 'Embedded Systems',
          type: 'Theory',
          ltpc: '3 0 0 3',
          total_hours: 50,
          int1_hours: 30,
          int2_hours: 20,
          lab_hours: 0,
          department: 'Mechanical Engineering',
          class_id: 'CL_MECH',
          faculty_id: 'FAC_MECH',
        }]];
      }
      if (q.includes('FROM classes WHERE id = ?')) {
        return [[{ id: 'CL_MECH', name: 'MECH II Year', department: 'Mechanical Engineering', year_label: 'II', semester: 4, regulation: '2025' }]];
      }
      if (q.includes('SELECT id, status FROM marks_sessions')) {
        return [[]];
      }
      if (q.includes('INSERT INTO session_attendance')) {
        savedAttendanceRows.push({
          studentId: params[1],
          hoursAttended: params[2],
          attendanceMark: params[4],
        });
        return [{ affectedRows: 1 }];
      }
      if (q.includes('FROM staffs WHERE id = ?')) {
        return [[{ id: 'FAC_MECH', name: 'Mech Faculty', role: 'faculty', department: 'Mechanical Engineering', password: 'pw' }]];
      }
      return [[]];
    },
  };

  db.getConnection = async () => mockConn;
  db.execute = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    if (/^(INSERT|UPDATE|DELETE|ALTER|TRUNCATE)/i.test(q)) {
      getDbWriteAttempted = true;
    }
    if (q.includes('FROM staffs WHERE id = ?')) {
      return [[{ id: 'FAC_MECH', name: 'Mech Faculty', role: 'faculty', department: 'Mechanical Engineering', password: 'pw' }]];
    }
    if (q.includes('FROM marks_sessions ms') && q.includes('WHERE ms.id = ?')) {
      const sid = String(params[0] || '');
      const s = mockSessions[sid];
      return [s ? [{
        ...s,
        code: s.subject_id,
        subject: s.subject_type === 'Practical' ? 'Embedded Lab' : 'Embedded Systems',
        staff_department: 'Mechanical Engineering',
        class_name: 'MECH II Year',
        class_dept: 'Mechanical Engineering',
      }] : []];
    }
    if (q.includes('FROM department_hod_appointments')) return [[]];
    if (q.includes('FROM assessment_components WHERE session_id = ?')) return [[]];
    if (q.includes('FROM marks m')) return [[]];
    if (q.includes('FROM session_attendance WHERE session_id = ?')) {
      const sid = String(params[0] || '');
      if (sid === 'PURE_LAB_1') {
        return [[{ student_id: 'STU_LAB', hours_attended: 30, actual_taken_hours: 30, attendance_mark: 4, internal_exam_mark: 85, lab_attendance: 30, lab_mark: 85 }]];
      }
      if (sid === 'IA1_NULL_DENOM') {
        // 24/25 = 96% -> 5 marks (uses sub_int1_hours=25, NOT 30 or 20)
        return [[{ student_id: 'STU_IA1_NULL', hours_attended: 24, actual_taken_hours: 24, attendance_mark: 2, internal_exam_mark: 80, lab_attendance: null, lab_mark: null }]];
      }
      if (sid === 'IA2_NULL_DENOM') {
        // 18/20 = 90% -> 3 marks (uses sub_int2_hours=20, NOT 25 or 30)
        return [[{ student_id: 'STU_IA2_NULL', hours_attended: 18, actual_taken_hours: 18, attendance_mark: 5, internal_exam_mark: 80, lab_attendance: null, lab_mark: null }]];
      }
      if (sid === 'IA2_ZERO_DENOM') {
        // Explicit 0 total_hours on session -> 0 marks (not treated as missing/20/30)
        return [[{ student_id: 'STU_IA2_ZERO', hours_attended: 18, actual_taken_hours: 18, attendance_mark: 5, internal_exam_mark: 80, lab_attendance: null, lab_mark: null }]];
      }
      // Stale incorrect stored positive attendance_mark=5 for 18/20 (should recalculate to 3!)
      return [[
        { student_id: 'STU_18_20', hours_attended: 18, actual_taken_hours: 18, attendance_mark: 5, internal_exam_mark: 80, lab_attendance: null, lab_mark: null },
        { student_id: 'STU_19_20', hours_attended: 19, actual_taken_hours: 19, attendance_mark: 3, internal_exam_mark: 80, lab_attendance: null, lab_mark: null },
      ]];
    }
    return [[]];
  };

  const app = express();
  app.use(express.json());
  app.use('/api/marks', marksRouter);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const token = authMod.generateAuthToken({
    id: 'FAC_MECH',
    role: 'faculty',
    pwf: authMod.computePasswordFingerprint('pw'),
  });

  await asyncTest('POST /api/marks/submit (IA2, 20h) rejects client attendanceMark overrides & ignores maxActualHours/IA1', async () => {
    savedAttendanceRows.length = 0;
    const res = await makeRequest(server, 'POST', '/api/marks/submit', { Authorization: `Bearer ${token}` }, {
      regulation: '2025',
      subjectId: 'SUB_EC25C17',
      classId: 'CL_MECH',
      staffId: 'FAC_MECH',
      sessionLabel: 'internal2',
      totalHours: 20,
      int1Hours: 30,
      int2Hours: 20,
      status: 'draft',
      components: [{ typeId: 'cia1', label: 'CIA 1', conductedMax: 100, maxMarks: 95 }],
      marks: [],
      attendance: [
        { studentId: 'S20', hoursAttended: 20, attendanceMark: 1, int1AttendanceHours: 10 },
        { studentId: 'S19', hoursAttended: 19, attendanceMark: 0, int1AttendanceHours: 10 },
        { studentId: 'S18', hoursAttended: 18, attendanceMark: 5, int1AttendanceHours: 30 },
        { studentId: 'S17', hoursAttended: 17, attendanceMark: 5, int1AttendanceHours: 30 },
        { studentId: 'S16', hoursAttended: 16, attendanceMark: 5, int1AttendanceHours: 30 },
        { studentId: 'S15', hoursAttended: 15, attendanceMark: 5, int1AttendanceHours: 30 },
        { studentId: 'S_OVER', hoursAttended: 25, attendanceMark: 0, int1AttendanceHours: 0 },
        { studentId: 'S_NEG', hoursAttended: -4, attendanceMark: 5, int1AttendanceHours: 30 },
      ],
    });
    assert.strictEqual(res.status, 200);
    const byId = Object.fromEntries(savedAttendanceRows.map(r => [r.studentId, r]));
    assert.strictEqual(byId.S20.attendanceMark, 5);
    assert.strictEqual(byId.S19.attendanceMark, 5);
    assert.strictEqual(byId.S18.attendanceMark, 3);
    assert.strictEqual(byId.S17.attendanceMark, 2);
    assert.strictEqual(byId.S16.attendanceMark, 1);
    assert.strictEqual(byId.S15.attendanceMark, 0);
    assert.strictEqual(byId.S_OVER.attendanceMark, 5);
    assert.strictEqual(byId.S_NEG.attendanceMark, 0);
    assert.strictEqual(byId.S_NEG.hoursAttended, 0);
  });

  await asyncTest('POST /api/marks/submit (IA2, explicit 0 prescribed hours) returns 0 marks safely', async () => {
    savedAttendanceRows.length = 0;
    const res = await makeRequest(server, 'POST', '/api/marks/submit', { Authorization: `Bearer ${token}` }, {
      regulation: '2025',
      subjectId: 'SUB_EC25C17',
      classId: 'CL_MECH',
      staffId: 'FAC_MECH',
      sessionLabel: 'internal2',
      totalHours: 0,
      int1Hours: 30,
      int2Hours: 0,
      status: 'draft',
      components: [{ typeId: 'cia1', label: 'CIA 1', conductedMax: 100, maxMarks: 95 }],
      marks: [],
      attendance: [{ studentId: 'S_ZERO_DENOM', hoursAttended: 10, attendanceMark: 5 }],
    });
    assert.strictEqual(res.status, 200);
    const byId = Object.fromEntries(savedAttendanceRows.map(r => [r.studentId, r.attendanceMark]));
    assert.strictEqual(byId.S_ZERO_DENOM, 0);
  });

  await asyncTest('POST /api/marks/submit prioritizes actualTakenHours over hoursAttended and preserves explicit 0 consistently in totals & storage', async () => {
    savedAttendanceRows.length = 0;
    const res = await makeRequest(server, 'POST', '/api/marks/submit', { Authorization: `Bearer ${token}` }, {
      regulation: '2025',
      subjectId: 'SUB_EC25C17',
      classId: 'CL_MECH',
      staffId: 'FAC_MECH',
      sessionLabel: 'internal2',
      totalHours: 20,
      int1Hours: 30,
      int2Hours: 20,
      status: 'draft',
      components: [{ typeId: 'cia1', label: 'CIA 1', conductedMax: 100, maxMarks: 95 }],
      marks: [],
      attendance: [
        { studentId: 'S_SAME', actualTakenHours: 19, hoursAttended: 19 },
        { studentId: 'S_DIFF', actualTakenHours: 18, hoursAttended: 20 },
        { studentId: 'S_EXPLICIT_ZERO', actualTakenHours: 0, hoursAttended: 20 },
        { studentId: 'S_FALLBACK', hoursAttended: 19 },
      ],
    });
    assert.strictEqual(res.status, 200);
    const byId = Object.fromEntries(savedAttendanceRows.map(r => [r.studentId, r]));
    assert.strictEqual(byId.S_SAME.hoursAttended, 19);
    assert.strictEqual(byId.S_SAME.attendanceMark, 5);
    assert.strictEqual(byId.S_DIFF.hoursAttended, 18);
    assert.strictEqual(byId.S_DIFF.attendanceMark, 3);
    assert.strictEqual(byId.S_EXPLICIT_ZERO.hoursAttended, 0);
    assert.strictEqual(byId.S_EXPLICIT_ZERO.attendanceMark, 0);
    assert.strictEqual(byId.S_FALLBACK.hoursAttended, 19);
    assert.strictEqual(byId.S_FALLBACK.attendanceMark, 5);
    // Student totals avgScore = (5 + 3 + 0 + 5) / 4 = 3.25
    assert.strictEqual(res.body.avgScore, 3.25);
  });

  await asyncTest('GET /api/marks/sessions/:id recalculates IA2 marks from saved hours (ignores stale positive DB mark) without DB writes', async () => {
    getDbWriteAttempted = false;
    const res = await makeRequest(server, 'GET', '/api/marks/sessions/IA2_STALE', { Authorization: `Bearer ${token}` });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(getDbWriteAttempted, false);
    assert.strictEqual(res.body.attendanceMarks.STU_18_20, 3); // recalculated from 18/20, NOT stale 5
    assert.strictEqual(res.body.attendanceMarks.STU_19_20, 5); // recalculated from 19/20, NOT stale 3
  });

  await asyncTest('GET /api/marks/sessions/:id preserves pure-lab attendance behaviour', async () => {
    const res = await makeRequest(server, 'GET', '/api/marks/sessions/PURE_LAB_1', { Authorization: `Bearer ${token}` });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.attendanceMarks.STU_LAB, 4);
  });

  await asyncTest('GET /api/marks/sessions/:id falls back to sub_int1_hours for legacy NULL total_hours on IA1', async () => {
    const res = await makeRequest(server, 'GET', '/api/marks/sessions/IA1_NULL_DENOM', { Authorization: `Bearer ${token}` });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.attendanceMarks.STU_IA1_NULL, 5); // 24/25 = 96% -> 5
  });

  await asyncTest('GET /api/marks/sessions/:id falls back to sub_int2_hours for legacy NULL total_hours on IA2', async () => {
    const res = await makeRequest(server, 'GET', '/api/marks/sessions/IA2_NULL_DENOM', { Authorization: `Bearer ${token}` });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.attendanceMarks.STU_IA2_NULL, 3); // 18/20 = 90% -> 3
  });

  await asyncTest('GET /api/marks/sessions/:id preserves explicit 0 total_hours (returns 0 marks)', async () => {
    const res = await makeRequest(server, 'GET', '/api/marks/sessions/IA2_ZERO_DENOM', { Authorization: `Bearer ${token}` });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.attendanceMarks.STU_IA2_ZERO, 0);
  });

  server.close();
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
