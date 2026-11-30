/**
 * Regression tests for Dr. C. Chithra (S&H HOD) marks-entry & freeze authorization
 * Runs completely in-memory against the isolated worktree server/routes/marks.js.
 */
const assert = require('assert');
const express = require('../server/node_modules/express');
const http = require('http');
const path = require('path');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_test_auth_secret_minimum_32_characters_for_isolation_key!';

const dotenv = require('../server/node_modules/dotenv');
dotenv.config = () => ({ parsed: {} });

const mysql = require('../server/node_modules/mysql2/promise');
mysql.createPool = () => {
  throw new Error('Live DB disabled');
};

const wtRoot = process.env.TEST_WORKTREE || path.resolve(__dirname, '..');
const marksRoutes = require(path.join(wtRoot, 'server/routes/marks.js')).default || require(path.join(wtRoot, 'server/routes/marks.js'));
const db = require(path.join(wtRoot, 'server/db.js')).default || require(path.join(wtRoot, 'server/db.js'));
const { generateAuthToken, computePasswordFingerprint } = require(path.join(wtRoot, 'server/routes/auth.js'));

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
      { id: 'FAC015', name: 'Prof. S&H Two', role: 'faculty', department: 'S&H', email: 'sh2@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_ACT_SH', name: 'Dr. Acting SH', role: 'faculty', department: 'Science and Humanities', email: 'actsh@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CSE_HOD', name: 'Dr. CSE HOD', role: 'hod', department: 'Computer Science and Engineering', email: 'csehod@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CSE_1', name: 'Prof. CSE One', role: 'faculty', department: 'Computer Science and Engineering', email: 'cse1@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC999', name: 'Prof. Unrelated', role: 'faculty', department: 'Mechanical Engineering', email: 'mech@nscet.org', password: pwHash, is_active: 1 },
    ],
    appointments: [
      { id: 1, staff_id: 'FAC002', department_code: 'S&H', department_name: 'Science and Humanities', is_active: 1, effective_from: '2025-01-01 00:00:00', effective_to: null },
      { id: 2, staff_id: 'FAC_CSE_HOD', department_code: 'CSE', department_name: 'Computer Science and Engineering', is_active: 1, effective_from: '2025-01-01 00:00:00', effective_to: null },
    ],
    classes: [
      { id: 'CL_SH_1', name: 'I Year S&H A', department: 'Science and Humanities', regulation: '2025', semester: 1, batch: '2025-2029', class_coordinator: 'Prof. S&H One' },
      { id: 'CL_CSE_1', name: 'II Year CSE A', department: 'Computer Science and Engineering', regulation: '2025', semester: 1, batch: '2025-2029', class_coordinator: 'Prof. CSE One' },
    ],
    subjects: [
      { id: 'SUB_SH_1', code: 'MA25C01', name: 'Matrices and Calculus', type: 'Theory', ltpc: '3-1-0-4', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Science and Humanities', class_id: 'CL_SH_1', faculty_id: 'FAC012' },
      { id: 'SUB_SH_2', code: 'PH25C01', name: 'Engineering Physics', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'S&H', class_id: 'CL_SH_1', faculty_id: 'FAC015' },
      { id: 'SUB_CSE_1', code: 'CS25C01', name: 'Data Structures', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'CL_CSE_1', faculty_id: 'FAC_CSE_1' },
    ],
    students: [
      { id: 'STU1', reg_no: '921025104001', name: 'Student One', class_id: 'CL_SH_1' },
      { id: 'STU2', reg_no: '921024104001', name: 'Student CSE', class_id: 'CL_CSE_1' },
    ],
    marks_sessions: [],
    assessment_components: [],
    marks: [],
    session_attendance: [],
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
      const matches = state.appointments.filter((a) => a.department_code === deptCode).map((a) => ({ id: a.id }));
      return [matches, []];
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
    if (q.includes('FROM marks_sessions') && q.includes('WHERE id = ?') && !q.includes('JOIN')) {
      return [state.marks_sessions.filter((s) => Number(s.id) === Number(params[0])), []];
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
    if (q.startsWith('DELETE FROM assessment_components') || q.startsWith('DELETE FROM marks') || q.startsWith('DELETE FROM session_attendance')) {
      return [{ affectedRows: 0 }, []];
    }
    if (q.includes('FROM students WHERE class_id = ?')) {
      return [state.students.filter((st) => st.class_id === params[0]), []];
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
  const tokFac999 = generateAuthToken({ id: 'FAC999', role: 'faculty', department: 'Mechanical Engineering', pwf });
  const tokActingSh = generateAuthToken({ id: 'FAC_ACT_SH', role: 'faculty', department: 'Science and Humanities', pwf });

  const basePayload = (subjectId, classId, staffId, sessionLabel = 'internal1', actionType = 'save') => ({
    subjectId,
    classId,
    staffId,
    sessionLabel,
    totalHours: 20,
    components: [{ typeId: 'cia1', label: 'CIA 1', conductedMax: 100, maxMarks: 40 }],
    marks: [{ studentId: 'STU1', componentIndex: 0, marksObtained: 80 }],
    attendance: [{ studentId: 'STU1', hoursAttended: 19, actualTakenHours: 19 }],
    actionType,
  });

  try {
    // 1. Dr. C. Chithra (both S_CHITRA and FAC002) can save S&H subject assigned to FAC012
    const r1a = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, basePayload('SUB_SH_1', 'CL_SH_1', 'S_CHITRA', 'internal1', 'save'));
    check(r1a.status === 200 && r1a.body.success, '1a. Dr. Chithra (legacy S_CHITRA) saves S&H subject assigned to FAC012', JSON.stringify(r1a));
    const sess1 = state.marks_sessions.find((s) => s.subject_id === 'SUB_SH_1');
    check(sess1 && sess1.staff_id === 'FAC012', '1b. Assigned faculty FAC012 preserved as session owner', JSON.stringify(sess1));

    // 2. Dr. C. Chithra can save another S&H subject (PH25C01, dept='S&H', assigned to FAC015)
    const r2 = await reqApi('POST', '/api/marks/submit', tokChithraFac002, basePayload('SUB_SH_2', 'CL_SH_1', 'FAC002', 'internal1', 'save'));
    check(r2.status === 200 && r2.body.success, '2. Dr. Chithra (FAC002) saves second S&H subject (dept=S&H) assigned to FAC015', JSON.stringify(r2));
    const sess2 = state.marks_sessions.find((s) => s.subject_id === 'SUB_SH_2');
    check(sess2 && sess2.staff_id === 'FAC015', '2b. Assigned faculty FAC015 preserved as session owner', JSON.stringify(sess2));

    // 3. Dr. C. Chithra cannot save a CSE subject
    const r3 = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, basePayload('SUB_CSE_1', 'CL_CSE_1', 'S_CHITRA', 'internal1', 'save'));
    check(r3.status === 403, '3. Dr. Chithra cannot save CSE subject', JSON.stringify(r3));

    // 4. CSE HOD cannot save an S&H subject
    const r4 = await reqApi('POST', '/api/marks/submit', tokCseHod, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC_CSE_HOD', 'internal1', 'save'));
    check(r4.status === 403, '4. CSE HOD cannot save S&H subject', JSON.stringify(r4));

    // 5. Assigned faculty FAC012 can still save their own S&H subject
    const r5 = await reqApi('POST', '/api/marks/submit', tokFac012, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC012', 'internal1', 'save'));
    check(r5.status === 200 && r5.body.success, '5. Assigned faculty FAC012 saves own S&H subject', JSON.stringify(r5));

    // 6. Acting HOD authorization continues to work (swap S&H appointment to FAC_ACT_SH with role='faculty')
    state.appointments[0].staff_id = 'FAC_ACT_SH';
    const r6a = await reqApi('POST', '/api/marks/submit', tokActingSh, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC_ACT_SH', 'internal2', 'save'));
    check(r6a.status === 200 && r6a.body.success, '6a. Acting S&H HOD (role=faculty, active appointment) saves S&H subject', JSON.stringify(r6a));
    // Old HOD FAC002 is no longer active HOD for SUB_SH_1 once appointment moved
    const r6b = await reqApi('POST', '/api/marks/submit', tokChithraFac002, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC002', 'internal2', 'save'));
    check(r6b.status === 403, '6b. Non-appointed HOD is denied once appointment moves to acting HOD', JSON.stringify(r6b));
    // Restore Dr. Chithra appointment
    state.appointments[0].staff_id = 'FAC002';

    // 7. Unrelated staffId spoofing rejected + non-assigned faculty rejected + unlock restrictions intact
    const r7a = await reqApi('POST', '/api/marks/submit', tokChithraFac002, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC999', 'internal1', 'save'));
    check(r7a.status === 403, '7a. Unrelated staffId spoofing (FAC999) by HOD is rejected', JSON.stringify(r7a));
    const r7b = await reqApi('POST', '/api/marks/submit', tokFac999, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC999', 'internal1', 'save'));
    check(r7b.status === 403, '7b. Non-assigned faculty FAC999 cannot save SUB_SH_1', JSON.stringify(r7b));

    // 9. Freeze authorization: Dr. Chithra freezes SUB_SH_1 (draft -> locked); subsequent edit blocked; CSE HOD cannot unlock; Dr. Chithra can unlock
    const r9a = await reqApi('POST', '/api/marks/submit', tokChithraLegacy, basePayload('SUB_SH_1', 'CL_SH_1', 'S_CHITRA', 'internal1', 'frozen'));
    check(r9a.status === 200 && sess1.status === 'locked', '9a. Dr. Chithra freezes S&H subject assigned to FAC012', JSON.stringify(r9a));
    const r9b = await reqApi('POST', '/api/marks/submit', tokFac012, basePayload('SUB_SH_1', 'CL_SH_1', 'FAC012', 'internal1', 'save'));
    check(r9b.status === 403, '9b. Frozen sheet blocks edits until unlocked', JSON.stringify(r9b));
    const r9c = await reqApi('POST', '/api/marks/unlock-session', tokCseHod, { sessionId: sess1.id });
    check(r9c.status === 403, '9c. CSE HOD cannot unlock S&H session', JSON.stringify(r9c));
    const r9d = await reqApi('POST', '/api/marks/unlock-session', tokChithraLegacy, { sessionId: sess1.id });
    check(r9d.status === 200 && sess1.status === 'draft', '9d. Dr. Chithra unlocks S&H session', JSON.stringify(r9d));

    console.log(`\nSummary: ${passedTests}/${totalTests} passed`);
  } finally {
    server.close();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
