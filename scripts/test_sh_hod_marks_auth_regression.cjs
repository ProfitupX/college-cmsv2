/**
 * test_sh_hod_marks_auth_regression.cjs
 * Focused regression tests for S&H HOD (Dr. C. Chithra: S_CHITRA / FAC002)
 * marks-entry authorization, session-owner normalization, and isolation.
 */
const express = require('../server/node_modules/express');
const http = require('http');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_test_auth_secret_minimum_32_characters_for_isolation_key!';

const dotenv = require('../server/node_modules/dotenv');
dotenv.config = () => ({ parsed: {} });

const mysql = require('../server/node_modules/mysql2/promise');
mysql.createPool = () => {
  throw new Error('Live DB disabled for isolated regression tests');
};

const marksRoutes = require('../server/routes/marks.js').default || require('../server/routes/marks.js');
const db = require('../server/db.js').default || require('../server/db.js');
const { generateAuthToken, computePasswordFingerprint } = require('../server/routes/auth.js');

let totalTests = 0;
let passedTests = 0;

function check(cond, name, detail = '') {
  totalTests++;
  if (cond) {
    passedTests++;
    console.log(`  [PASS] ${name}`);
  } else {
    console.error(`  [FAIL] ${name} ${detail}`);
    throw new Error(`Failed: ${name} ${detail}`);
  }
}

async function run() {
  const pwHash = 'hashed_pw_test';
  const pwf = computePasswordFingerprint(pwHash);

  const state = {
    staffs: [
      { id: 'FAC002', name: 'Dr. C. Chithra', role: 'hod', department: 'Science and Humanities', email: 'c.chithra@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC012', name: 'Prof. S&H One', role: 'faculty', department: 'Science and Humanities', email: 'sh1@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC015', name: 'Prof. S&H Two', role: 'faculty', department: 'Science and Humanities', email: 'sh2@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_INCHARGE', name: 'Prof. Class Incharge', role: 'faculty', department: 'Science and Humanities', email: 'incharge@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CSE_HOD', name: 'Dr. CSE HOD', role: 'hod', department: 'Computer Science and Engineering', email: 'csehod@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CSE_1', name: 'Prof. CSE One', role: 'faculty', department: 'Computer Science and Engineering', email: 'cse1@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC999', name: 'Prof. Unrelated', role: 'faculty', department: 'Mechanical Engineering', email: 'mech@nscet.org', password: pwHash, is_active: 1 },
    ],
    appointments: [
      { id: 1, staff_id: 'FAC002', department_code: 'S&H', department_name: 'Science and Humanities', is_active: 1, effective_from: '2025-01-01 00:00:00', effective_to: null },
      { id: 2, staff_id: 'FAC_CSE_HOD', department_code: 'CSE', department_name: 'Computer Science and Engineering', is_active: 1, effective_from: '2025-01-01 00:00:00', effective_to: null },
    ],
    classes: [
      { id: 'CL_SH_1', name: 'I Year S&H A', department: 'Science and Humanities', regulation: '2025', semester: 1, batch: '2025-2029', class_coordinator: 'Prof. Class Incharge' },
      { id: 'CL_CSE_1', name: 'II Year CSE A', department: 'Computer Science and Engineering', regulation: '2025', semester: 1, batch: '2025-2029', class_coordinator: 'Prof. CSE One' },
    ],
    subjects: [
      { id: 'SUB_SH_1', code: 'MA25C01', name: 'Matrices and Calculus', type: 'Theory', ltpc: '3-1-0-4', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Science and Humanities', class_id: 'CL_SH_1', faculty_id: 'FAC012' },
      { id: 'SUB_SH_2', code: 'PH25C01', name: 'Engineering Physics', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Science and Humanities', class_id: 'CL_SH_1', faculty_id: 'FAC015' },
      { id: 'SUB_SH_UNASSIGNED', code: 'CY25C01', name: 'Engineering Chemistry', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Science and Humanities', class_id: 'CL_SH_1', faculty_id: null },
      { id: 'SUB_CSE_1', code: 'CS25C01', name: 'Data Structures', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'CL_CSE_1', faculty_id: 'FAC_CSE_1' },
    ],
    students: [
      { id: 'STU1', reg_no: '921025104001', name: 'Student One', class_id: 'CL_SH_1' },
      { id: 'STU2', reg_no: '921024104001', name: 'Student CSE', class_id: 'CL_CSE_1' },
    ],
    marks_sessions: [],
    assessment_components: [],
    nextSessionId: 100,
    nextCompId: 500,
  };

  async function mockExecute(sql, params = []) {
    const q = sql.trim();
    if (q.startsWith('SHOW COLUMNS FROM staffs')) {
      return [[{ Field: 'id' }, { Field: 'name' }, { Field: 'role' }, { Field: 'department' }, { Field: 'password' }, { Field: 'is_active' }], []];
    }
    if (q.startsWith('SHOW COLUMNS FROM ')) {
      return [[{ Field: 'id' }, { Field: 'exam_date' }, { Field: 'total_hours' }, { Field: 'internal2_total_hours' }], []];
    }
    if (q.includes('FROM staffs WHERE id = ?')) {
      const [uid, rawUid, email] = params;
      const found = state.staffs.filter((s) => s.id === uid || (s.id === 'FAC002' && rawUid === 'S_CHITRA') || s.email.toLowerCase() === String(email || '').toLowerCase());
      return [found, []];
    }
    if (q.includes('FROM department_hod_appointments dha')) {
      const deptCode = params[0];
      const matches = state.appointments
        .filter((a) => a.is_active === 1 && a.department_code === deptCode)
        .map((a) => {
          const st = state.staffs.find((s) => s.id === a.staff_id);
          return st ? { ...st, staff_is_active: st.is_active, appt_is_active: a.is_active, effective_from: a.effective_from, effective_to: a.effective_to, department_code: a.department_code, department_name: a.department_name } : null;
        })
        .filter(Boolean);
      return [matches, []];
    }
    if (q.includes('FROM department_hod_appointments')) {
      const deptCode = params[0];
      return [state.appointments.filter((a) => a.department_code === deptCode).map((a) => ({ id: a.id })), []];
    }
    if (q.includes('FROM subjects WHERE id = ? OR code = ?')) {
      const [id, code] = params;
      return [state.subjects.filter((s) => s.id === id || s.code === code), []];
    }
    if (q.includes('FROM subjects WHERE id = ?')) {
      return [state.subjects.filter((s) => s.id === params[0]), []];
    }
    if (q.includes('FROM classes WHERE id = ?')) {
      return [state.classes.filter((c) => c.id === params[0]), []];
    }
    if (q.includes('FROM marks_sessions WHERE subject_id = ? AND class_id = ? AND session_label = ?')) {
      const [subId, clsId, label] = params;
      return [state.marks_sessions.filter((s) => s.subject_id === subId && s.class_id === clsId && s.session_label === label), []];
    }
    if (q.includes('FROM marks_sessions ms') && q.includes('JOIN subjects')) {
      const s = state.marks_sessions.find((x) => Number(x.id) === Number(params[0]));
      if (!s) return [[], []];
      const sub = state.subjects.find((x) => x.id === s.subject_id) || {};
      const cls = state.classes.find((x) => x.id === s.class_id) || {};
      return [[{
        ...s,
        sub_dept: sub.department,
        sub_code: sub.code,
        sub_name: sub.name,
        sub_class_id: sub.class_id,
        subject_department: sub.department,
        subject_code: sub.code,
        subject_name: sub.name,
        subject_faculty_id: sub.faculty_id,
        class_department: cls.department,
        class_name: cls.name,
      }], []];
    }
    if (q.startsWith('INSERT INTO marks_sessions')) {
      const newSess = {
        id: state.nextSessionId++,
        subject_id: params[0],
        class_id: params[1],
        staff_id: params[2],
        session_label: params[3],
        exam_date: params[4],
        total_max: params[5],
        total_hours: params[6],
        internal2_total_hours: params[7],
        status: params[8],
        avg_score: params[9],
        student_count: params[10],
        remedial_action: params[11],
      };
      state.marks_sessions.push(newSess);
      return [{ insertId: newSess.id }, []];
    }
    if (q.startsWith('UPDATE marks_sessions SET status = \'draft\'')) {
      const s = state.marks_sessions.find((x) => Number(x.id) === Number(params[0]));
      if (s) s.status = 'draft';
      return [{ affectedRows: s ? 1 : 0 }, []];
    }
    if (q.startsWith('UPDATE marks_sessions SET')) {
      const id = params[params.length - 1];
      const s = state.marks_sessions.find((x) => Number(x.id) === Number(id));
      if (s) {
        s.staff_id = params[0];
        s.total_max = params[1];
        s.status = params.includes('locked') ? 'locked' : 'draft';
      }
      return [{ affectedRows: s ? 1 : 0 }, []];
    }
    if (q.startsWith('INSERT INTO assessment_components')) {
      const id = state.nextCompId++;
      state.assessment_components.push({ id, session_id: params[0] });
      return [{ insertId: id }, []];
    }
    if (q.includes('FROM students WHERE class_id = ?')) {
      return [state.students.filter((st) => st.class_id === params[0]), []];
    }
    return [[], []];
  }

  db.getConnection = async () => ({
    execute: mockExecute,
    query: mockExecute,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  });
  db.execute = mockExecute;
  db.query = mockExecute;

  const app = express();
  app.use(express.json());
  app.use('/api/marks', marksRoutes);

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  function reqApi(method, urlPath, token, body) {
    return new Promise((resolve, reject) => {
      const data = JSON.stringify(body || {});
      const r = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      }, (res) => {
        let out = '';
        res.on('data', (c) => (out += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(out || '{}') });
          } catch {
            resolve({ status: res.statusCode, body: { raw: out } });
          }
        });
      });
      r.on('error', reject);
      r.write(data);
      r.end();
    });
  }

  const tokChithraFac002 = generateAuthToken({ id: 'FAC002', role: 'hod', department: 'Science and Humanities', pwf });
  const tokChithraLegacy = generateAuthToken({ id: 'S_CHITRA', role: 'hod', department: 'Science and Humanities', pwf });
  const tokCseHod = generateAuthToken({ id: 'FAC_CSE_HOD', role: 'hod', department: 'Computer Science and Engineering', pwf });
  const tokFac012 = generateAuthToken({ id: 'FAC012', role: 'faculty', department: 'Science and Humanities', pwf });
  const tokIncharge = generateAuthToken({ id: 'FAC_INCHARGE', role: 'faculty', department: 'Science and Humanities', pwf });
  const tokFac999 = generateAuthToken({ id: 'FAC999', role: 'faculty', department: 'Mechanical Engineering', pwf });

  const makePayload = (subjectId, classId, staffId, sessionLabel = 'internal1', actionType = 'save') => {
    const p = {
      subjectId,
      classId,
      sessionLabel,
      totalHours: 20,
      components: [{ typeId: 'cia1', label: 'CIA 1', conductedMax: 100, maxMarks: 40 }],
      marks: [{ studentId: 'STU1', componentIndex: 0, marksObtained: 80 }],
      attendance: [{ studentId: 'STU1', hoursAttended: 19, actualTakenHours: 19 }],
      actionType,
    };
    if (staffId !== undefined) p.staffId = staffId;
    return p;
  };

  try {
    // 1. S&H HOD authenticated as S_CHITRA, submitted owner S_CHITRA -> allowed (effective FAC002)
    const r1 = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_1', 'CL_SH_1', 'S_CHITRA', 'internal1'));
    const s1 = state.marks_sessions.find((s) => s.id === r1.body.sessionId);
    check(r1.status === 200 && r1.body.success && s1.staff_id === 'FAC002', '1. Auth=S_CHITRA, staffId=S_CHITRA -> allowed & owner=FAC002', JSON.stringify(r1));

    // 2. S&H HOD authenticated as S_CHITRA, submitted owner FAC002 -> allowed (effective FAC002)
    const r2 = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC002', 'internal1'));
    const s2 = state.marks_sessions.find((s) => s.id === r2.body.sessionId);
    check(r2.status === 200 && r2.body.success && s2.staff_id === 'FAC002', '2. Auth=S_CHITRA, staffId=FAC002 -> allowed & owner=FAC002', JSON.stringify(r2));

    // 3. S&H HOD authenticated as FAC002, submitted owner S_CHITRA -> allowed (effective FAC002)
    const r3 = await reqApi('POST', '/api/marks/submit', tokChithraFac002, makePayload('SUB_SH_1', 'CL_SH_1', 'S_CHITRA', 'internal1'));
    const s3 = state.marks_sessions.find((s) => s.id === r3.body.sessionId);
    check(r3.status === 200 && r3.body.success && s3.staff_id === 'FAC002', '3. Auth=FAC002, staffId=S_CHITRA -> allowed & owner=FAC002', JSON.stringify(r3));

    // 4. S&H HOD saving a subject assigned to FAC012 -> allowed; session owner remains FAC012 when submitted as assigned faculty
    const r4 = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC012', 'internal1'));
    const s4 = state.marks_sessions.find((s) => s.id === r4.body.sessionId);
    check(r4.status === 200 && r4.body.success && s4.staff_id === 'FAC012', '4. S&H HOD saving SUB_SH_1 as assigned faculty FAC012 -> allowed & owner=FAC012', JSON.stringify(r4));

    // 5. S&H HOD saving a subject assigned to FAC015 -> allowed
    const r5 = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_2', 'CL_SH_1', 'S_CHITRA', 'internal1'));
    const s5 = state.marks_sessions.find((s) => s.id === r5.body.sessionId);
    check(r5.status === 200 && r5.body.success && s5.staff_id === 'FAC002', '5. S&H HOD saving SUB_SH_2 (assigned FAC015) -> allowed & owner=FAC002', JSON.stringify(r5));

    // 6. S&H HOD submitting an unrelated faculty ID (FAC999) -> HTTP 403
    const r6 = await reqApi('POST', '/api/marks/submit', tokChithraFac002, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC999', 'internal1'));
    check(r6.status === 403, '6. S&H HOD submitting unrelated staffId FAC999 -> HTTP 403', JSON.stringify(r6));

    // 7. S&H HOD attempting a CSE subject -> HTTP 403
    const r7 = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_CSE_1', 'CL_CSE_1', 'S_CHITRA', 'internal1'));
    check(r7.status === 403, '7. S&H HOD attempting CSE subject -> HTTP 403', JSON.stringify(r7));

    // 8. CSE HOD attempting an S&H subject -> HTTP 403
    const r8 = await reqApi('POST', '/api/marks/submit', tokCseHod, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC_CSE_HOD', 'internal1'));
    check(r8.status === 403, '8. CSE HOD attempting S&H subject -> HTTP 403', JSON.stringify(r8));

    // 9. Assigned faculty saving their own subject -> allowed (owner=FAC012)
    const r9 = await reqApi('POST', '/api/marks/submit', tokFac012, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC012', 'internal1'));
    const s9 = state.marks_sessions.find((s) => s.id === r9.body.sessionId);
    check(r9.status === 200 && r9.body.success && s9.staff_id === 'FAC012', '9. Assigned faculty FAC012 saving own subject -> allowed & owner=FAC012', JSON.stringify(r9));

    // 10. Non-assigned faculty attempting to save another faculty's subject -> HTTP 403
    const r10 = await reqApi('POST', '/api/marks/submit', tokFac999, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC999', 'internal1'));
    check(r10.status === 403, '10. Non-assigned faculty FAC999 saving SUB_SH_1 -> HTTP 403', JSON.stringify(r10));

    // 11. Missing staffId -> existing default owner behavior preserved
    const r11a = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_1', 'CL_SH_1', undefined, 'internal2'));
    const s11a = state.marks_sessions.find((s) => s.id === r11a.body.sessionId);
    check(r11a.status === 200 && s11a.staff_id === 'FAC012', '11a. Missing staffId on assigned subject -> default owner FAC012', JSON.stringify(r11a));
    const r11b = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_UNASSIGNED', 'CL_SH_1', undefined, 'internal1'));
    const s11b = state.marks_sessions.find((s) => s.id === r11b.body.sessionId);
    check(r11b.status === 200 && s11b.staff_id === 'FAC002', '11b. Missing staffId on unassigned subject -> default owner FAC002', JSON.stringify(r11b));

    // 12. Class Incharge authorization remains unchanged
    const r12 = await reqApi('POST', '/api/marks/submit', tokIncharge, makePayload('SUB_SH_1', 'CL_SH_1', 'FAC012', 'internal1'));
    const s12 = state.marks_sessions.find((s) => s.id === r12.body.sessionId);
    check(r12.status === 200 && r12.body.success && s12.staff_id === 'FAC012', '12. Class Incharge saving assigned class subject -> allowed & owner=FAC012', JSON.stringify(r12));

    // 13. Freeze and unlock authorization remains unchanged
    const r13a = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, makePayload('SUB_SH_1', 'CL_SH_1', 'S_CHITRA', 'internal1', 'frozen'));
    check(r13a.status === 200 && s12.status === 'locked', '13a. S&H HOD freezes SUB_SH_1 -> locked', JSON.stringify(r13a));
    const r13b = await reqApi('POST', '/api/marks/unlock-session', tokCseHod, { sessionId: s12.id });
    check(r13b.status === 403, '13b. CSE HOD cannot unlock S&H session -> HTTP 403', JSON.stringify(r13b));
    const r13c = await reqApi('POST', '/api/marks/unlock-session', tokFac012, { sessionId: s12.id });
    check(r13c.status === 403, '13c. Non-HOD assigned faculty cannot directly unlock frozen session -> HTTP 403', JSON.stringify(r13c));
    const r13d = await reqApi('POST', '/api/marks/unlock-session', tokChithraLegacy, { sessionId: s12.id });
    check(r13d.status === 200 && s12.status === 'draft', '13d. S&H HOD unlocks S&H session -> draft', JSON.stringify(r13d));

    console.log(`\nSummary: ${passedTests}/${totalTests} passed`);
  } finally {
    server.close();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
