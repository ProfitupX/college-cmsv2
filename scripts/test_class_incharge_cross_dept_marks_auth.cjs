/**
 * test_class_incharge_cross_dept_marks_auth.cjs
 * Regression tests for Class In-charge cross-department I Year assigned-subject authorization
 * (Mrs. N. Thisha: Class In-charge of I Year Mech, teaching subjects across I Year departments).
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
      { id: 'S_THISHA', name: 'Mrs.N.Thisha', role: 'class_coordinator', department: 'Science and Humanities', email: 'thisha.tamil@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC002', name: 'Dr. C. Chithra', role: 'hod', department: 'Science and Humanities', email: 'c.chithra@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_OTHER', name: 'Prof. Other', role: 'faculty', department: 'Computer Science and Engineering', email: 'other@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_MECH_1', name: 'Prof. Mech One', role: 'faculty', department: 'Mechanical Engineering', email: 'mech1@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_ORD', name: 'Prof. Ordinary', role: 'faculty', department: 'Information Technology', email: 'ord@nscet.org', password: pwHash, is_active: 1 },
    ],
    appointments: [
      { id: 1, staff_id: 'FAC002', department_code: 'S&H', department_name: 'Science and Humanities', is_active: 1, effective_from: '2025-01-01 00:00:00', effective_to: null },
    ],
    classes: [
      { id: 'C_SH_MECH_1', name: 'I Year Mech', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Mrs.N.Thisha, AP/Tamil' },
      { id: 'C_SH_CSE_A_1', name: 'I Year CSE A', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Mrs.N.Shanmuga Priya TF/Maths' },
      { id: 'C_SH_CSE_B_1', name: 'I Year CSE B', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Mrs.N.Shanmuga Priya TF/Maths' },
      { id: 'C_SH_IT_1', name: 'I Year IT', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Mrs.K.Amuthavalli TF/Maths' },
      { id: 'C_SH_ECE_1', name: 'I Year ECE', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Dr.P.Anto Christy, AP/Phy' },
      { id: 'C_SH_EEE_1', name: 'I Year EEE', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Mrs.K.Amuthavalli, TF/Maths' },
      { id: 'C_SH_AIDS_1', name: 'I Year AI & DS', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Ms.D.I.Amirtha,TF/Eng' },
      { id: 'C_SH_CIVIL_1', name: 'I Year Civil', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', class_coordinator: 'Dr.P.Diana, AP/Phy' },
      { id: 'C_SH_CSE_1', name: 'I Year CSE A', department: 'Computer Science and Engineering', year_label: 'I', semester: 1, batch: '2025-2029', class_coordinator: 'Mrs.N.Shanmuga Priya TF/Maths' },
      { id: 'C_CSE_II', name: 'II Year CSE A', department: 'Computer Science and Engineering', year_label: 'II', semester: 3, batch: '2025-2029', class_coordinator: 'Prof. CSE Coord' },
      { id: 'C_MECH_III', name: 'III Year Mech', department: 'Mechanical Engineering', year_label: 'III', semester: 5, batch: '2025-2029', class_coordinator: 'Mr.P.Surulimani' },
      { id: 'C_ECE_IV', name: 'IV Year ECE', department: 'Electronics and Communication Engineering', year_label: 'IV', semester: 7, batch: '2025-2029', class_coordinator: 'Prof. ECE Coord' },
      { id: 'C_SH_IT_SEM2', name: 'I Year IT Sem 2', department: 'Information Technology', year_label: 'I', semester: 2, batch: '2025-2029', class_coordinator: 'Mrs.K.Amuthavalli TF/Maths' },
      { id: 'CL_1795140566', name: 'ME I CSE', department: 'Computer Science and Engineering', year_label: 'I', semester: 1, batch: '2025-2029', class_coordinator: 'Prof. PG Coord' },
      { id: 'C_MISSING_YEAR', name: 'I Year CSE Missing Label', department: 'Computer Science and Engineering', year_label: null, semester: 1, batch: '2025-2029', class_coordinator: 'Prof. X' },
      { id: 'C_BAD_YEAR', name: 'I Year CSE Bad Label', department: 'Computer Science and Engineering', year_label: '1ST', semester: 1, batch: '2025-2029', class_coordinator: 'Prof. X' },
      { id: 'C_BAD_SEM3', name: 'I Year CSE Bad Sem 3', department: 'Computer Science and Engineering', year_label: 'I', semester: 3, batch: '2025-2029', class_coordinator: 'Prof. X' },
      { id: 'C_BAD_SEM_STR', name: 'I Year CSE Invalid Sem', department: 'Computer Science and Engineering', year_label: 'I', semester: 'abc', batch: '2025-2029', class_coordinator: 'Prof. X' },
      { id: 'C_MISSING_SEM', name: 'I Year Civil Missing Sem', department: 'Civil Engineering', year_label: 'I', semester: null, batch: '2025-2029', class_coordinator: 'Dr.P.Diana, AP/Phy' },
      { id: 'CL_UNREG_PG_1', name: 'M.E. VLSI Design', department: 'Electronics and Communication Engineering', year_label: 'I', semester: 1, batch: '2026-2028', class_coordinator: 'Prof. PG VLSI' },
      { id: 'CL_UNREG_PG_2', name: 'M.Tech Data Science', department: 'Computer Science and Engineering', year_label: 'I', semester: 2, batch: '2026-2028', class_coordinator: 'Prof. PG DS' },
    ],
    subjects: [
      { id: 'SUB_MECH_OWN', code: 'GE25C01', name: 'Heritage of Tamils (Mech)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_MECH_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_MECH_OTHER', code: 'ME25C01', name: 'Engineering Graphics', type: 'Theory', ltpc: '3-1-0-4', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Mechanical Engineering', class_id: 'C_SH_MECH_1', faculty_id: 'FAC_MECH_1' },
      { id: 'SUB_CSE_OWN', code: 'GE25C01', name: 'Heritage of Tamils (CSE)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_CSE_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_CSE_OTHER', code: 'CS25C01', name: 'C Programming (CSE)', type: 'Theory', ltpc: '3-1-0-4', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'C_SH_CSE_1', faculty_id: 'FAC_OTHER' },
      { id: 'SUB_IT_OWN', code: 'GE25C01', name: 'Heritage of Tamils (IT)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_IT_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_IT_UNASSIGNED', code: 'IT25C01', name: 'Python (IT)', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Information Technology', class_id: 'C_SH_IT_1', faculty_id: null },
      { id: 'SUB_IT_ORD', code: 'IT25C02', name: 'Web Basics (IT)', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Information Technology', class_id: 'C_SH_IT_1', faculty_id: 'FAC_ORD' },
      { id: 'SUB_ECE_OWN', code: 'GE25C01', name: 'Heritage of Tamils (ECE)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_ECE_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_SH_HOD', code: 'MA25C01', name: 'Matrices and Calculus', type: 'Theory', ltpc: '3-1-0-4', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_CSE_1', faculty_id: 'FAC_OTHER' },
      { id: 'SUB_CSE_II_THISHA', code: 'CS25301', name: 'II Year CSE Elective', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'C_CSE_II', faculty_id: 'S_THISHA' },
      { id: 'SUB_MECH_III_THISHA', code: 'ME25501', name: 'III Year Mech Elective', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Mechanical Engineering', class_id: 'C_MECH_III', faculty_id: 'S_THISHA' },
      { id: 'SUB_ECE_IV_THISHA', code: 'EC25701', name: 'IV Year ECE Elective', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Electronics and Communication Engineering', class_id: 'C_ECE_IV', faculty_id: 'S_THISHA' },
      { id: 'SUB_IT_SEM2_THISHA', code: 'GE25C02', name: 'Tamils and Tech (IT Sem 2)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_IT_SEM2', faculty_id: 'S_THISHA' },
      { id: 'SUB_PG_THISHA', code: 'CP25101', name: 'PG CSE Subject', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'CL_1795140566', faculty_id: 'S_THISHA' },
      { id: 'SUB_MISSING_YEAR', code: 'GE25C01', name: 'Missing Year Label Sub', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'C_MISSING_YEAR', faculty_id: 'S_THISHA' },
      { id: 'SUB_BAD_YEAR', code: 'GE25C01', name: 'Unexpected Year Label Sub', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'C_BAD_YEAR', faculty_id: 'S_THISHA' },
      { id: 'SUB_BAD_SEM3', code: 'GE25C01', name: 'Inconsistent Sem 3 Sub', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'C_BAD_SEM3', faculty_id: 'S_THISHA' },
      { id: 'SUB_BAD_SEM_STR', code: 'GE25C01', name: 'Invalid Sem String Sub', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'C_BAD_SEM_STR', faculty_id: 'S_THISHA' },
      { id: 'SUB_MISSING_SEM', code: 'GE25C01', name: 'Missing Sem I Year UG Sub', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Civil Engineering', class_id: 'C_MISSING_SEM', faculty_id: 'S_THISHA' },
      { id: 'SUB_MISSING_CLASS', code: 'GE25C01', name: 'Missing Class Row Sub', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Civil Engineering', class_id: 'C_NONEXISTENT', faculty_id: 'S_THISHA' },
      { id: 'SUB_UNREG_PG_1', code: 'VL25101', name: 'Unregistered PG VLSI Sub', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Electronics and Communication Engineering', class_id: 'CL_UNREG_PG_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_UNREG_PG_2', code: 'DS25201', name: 'Unregistered PG DS Sub', type: 'Theory', ltpc: '3-0-0-3', total_hours: 60, int1_hours: 30, int2_hours: 30, lab_hours: 0, department: 'Computer Science and Engineering', class_id: 'CL_UNREG_PG_2', faculty_id: 'S_THISHA' },
      { id: 'SUB_SH_AIDS_1', code: 'GE25C01', name: 'Tamils (AI&DS)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_AIDS_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_SH_CIVIL_1', code: 'GE25C01', name: 'Tamils (Civil)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_CIVIL_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_SH_CSE_B_1', code: 'GE25C01', name: 'Tamils (CSE B)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_CSE_B_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_SH_EEE_1', code: 'GE25C01', name: 'Tamils (EEE)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_EEE_1', faculty_id: 'S_THISHA' },
      { id: 'SUB_SH_CSE_A_1', code: 'GE25C01', name: 'Tamils (CSE A)', type: 'Theory', ltpc: '1-0-0-1', total_hours: 30, int1_hours: 15, int2_hours: 15, lab_hours: 0, department: 'Science and Humanities', class_id: 'C_SH_CSE_A_1', faculty_id: 'S_THISHA' },
    ],
    students: [
      { id: 'STU1', reg_no: '921025104001', name: 'Student Mech', class_id: 'C_SH_MECH_1' },
      { id: 'STU2', reg_no: '921025104002', name: 'Student CSE', class_id: 'C_SH_CSE_1' },
      { id: 'STU3', reg_no: '921025104003', name: 'Student IT', class_id: 'C_SH_IT_1' },
      { id: 'STU4', reg_no: '921025104004', name: 'Student ECE', class_id: 'C_SH_ECE_1' },
      { id: 'STU5', reg_no: '921024104001', name: 'Student II CSE', class_id: 'C_CSE_II' },
      { id: 'STU6', reg_no: '921023104001', name: 'Student III Mech', class_id: 'C_MECH_III' },
      { id: 'STU7', reg_no: '921022104001', name: 'Student IV ECE', class_id: 'C_ECE_IV' },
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
    if (q.includes('FROM classes WHERE id = ?')) {
      return [state.classes.filter((c) => c.id === params[0]), []];
    }
    if (q.includes('FROM marks_sessions WHERE subject_id = ? AND class_id = ? AND session_label = ?')) {
      const [subId, clsId, label] = params;
      return [state.marks_sessions.filter((s) => s.subject_id === subId && s.class_id === clsId && s.session_label === label), []];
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
        status: params.includes('locked') ? 'locked' : 'draft',
        avg_score: params[9],
        student_count: params[10],
        remedial_action: params[11],
      };
      state.marks_sessions.push(newSess);
      return [{ insertId: newSess.id }, []];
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

  const tokThisha = generateAuthToken({ id: 'S_THISHA', role: 'class_coordinator', department: 'Science and Humanities', pwf });
  const tokChithra = generateAuthToken({ id: 'FAC002', role: 'hod', department: 'Science and Humanities', pwf });
  const tokOrd = generateAuthToken({ id: 'FAC_ORD', role: 'faculty', department: 'Information Technology', pwf });

  const payload = (subjectId, classId, staffId, studentId, actionType = 'save') => ({
    subjectId,
    classId,
    staffId,
    sessionLabel: 'internal1',
    totalHours: 15,
    components: [{ typeId: 'cia1', label: 'CIA 1', conductedMax: 100, maxMarks: 40 }],
    marks: [{ studentId, componentIndex: 0, marksObtained: 80 }],
    attendance: [{ studentId, hoursAttended: 14, actualTakenHours: 14 }],
    actionType,
  });

  try {
    // 1. Thisha assigned I Year Mechanical subject -> allowed
    const r1 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_MECH_OWN', 'C_SH_MECH_1', 'S_THISHA', 'STU1', 'save'));
    const s1 = state.marks_sessions.find((s) => s.id === r1.body.sessionId);
    check(r1.status === 200 && r1.body.success && s1.staff_id === 'S_THISHA', '1. Thisha assigned I Year Mech subject -> allowed', JSON.stringify(r1));

    // 2. Thisha assigned I Year CSE subject -> allowed
    const r2 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_CSE_OWN', 'C_SH_CSE_1', 'S_THISHA', 'STU2', 'save'));
    const s2 = state.marks_sessions.find((s) => s.id === r2.body.sessionId);
    check(r2.status === 200 && r2.body.success && s2.staff_id === 'S_THISHA', '2. Thisha assigned I Year CSE subject -> allowed', JSON.stringify(r2));

    // 3. Thisha assigned I Year IT subject -> allowed (freeze)
    const r3 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_IT_OWN', 'C_SH_IT_1', 'S_THISHA', 'STU3', 'frozen'));
    const s3 = state.marks_sessions.find((s) => s.id === r3.body.sessionId);
    check(r3.status === 200 && s3.status === 'locked' && s3.staff_id === 'S_THISHA', '3. Thisha assigned I Year IT subject (freeze) -> allowed', JSON.stringify(r3));

    // 4. Thisha assigned I Year ECE subject -> allowed
    const r4 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_ECE_OWN', 'C_SH_ECE_1', 'S_THISHA', 'STU4', 'save'));
    const s4 = state.marks_sessions.find((s) => s.id === r4.body.sessionId);
    check(r4.status === 200 && r4.body.success && s4.staff_id === 'S_THISHA', '4. Thisha assigned I Year ECE subject -> allowed', JSON.stringify(r4));

    // 5. Thisha unassigned I Year subject -> denied
    const r5 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_IT_UNASSIGNED', 'C_SH_IT_1', 'S_THISHA', 'STU3', 'save'));
    check(r5.status === 403, '5. Thisha unassigned I Year IT subject -> denied (403)', JSON.stringify(r5));

    // 6. Thisha subject assigned to another faculty -> denied
    const r6 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_CSE_OTHER', 'C_SH_CSE_1', 'S_THISHA', 'STU2', 'save'));
    check(r6.status === 403, '6. Thisha I Year CSE subject assigned to FAC_OTHER -> denied (403)', JSON.stringify(r6));

    // 7. Thisha assigned II Year subject through cross-department exception -> denied
    const r7 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_CSE_II_THISHA', 'C_CSE_II', 'S_THISHA', 'STU5', 'save'));
    check(r7.status === 403, '7. Thisha II Year CSE subject -> denied (403)', JSON.stringify(r7));

    // 8. Thisha assigned III Year subject through cross-department exception -> denied
    const r8 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_MECH_III_THISHA', 'C_MECH_III', 'S_THISHA', 'STU6', 'save'));
    check(r8.status === 403, '8. Thisha III Year Mech subject -> denied (403)', JSON.stringify(r8));

    // 9. Thisha assigned IV Year subject through cross-department exception -> denied
    const r9 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_ECE_IV_THISHA', 'C_ECE_IV', 'S_THISHA', 'STU7', 'save'));
    check(r9.status === 403, '9. Thisha IV Year ECE subject -> denied (403)', JSON.stringify(r9));

    // 10 & 14. Official Mechanical Class In-charge permissions remain unchanged & session owner preserved
    const r10 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_MECH_OTHER', 'C_SH_MECH_1', 'S_THISHA', 'STU1', 'save'));
    const s10 = state.marks_sessions.find((s) => s.id === r10.body.sessionId);
    check(r10.status === 200 && s10.staff_id === 'FAC_MECH_1', '10/14. Official Mech Class In-charge saves Mech subject & preserves FAC_MECH_1 owner', JSON.stringify(r10));

    // 11. Ordinary faculty assigned-subject access remains unchanged
    const r11 = await reqApi('POST', '/api/marks/submit', tokOrd, payload('SUB_IT_ORD', 'C_SH_IT_1', 'FAC_ORD', 'STU3', 'save'));
    const s11 = state.marks_sessions.find((s) => s.id === r11.body.sessionId);
    check(r11.status === 200 && s11.staff_id === 'FAC_ORD', '11. Ordinary faculty FAC_ORD saves own subject -> allowed & owner=FAC_ORD', JSON.stringify(r11));

    // 12. S&H HOD authorization remains unchanged
    const r12 = await reqApi('POST', '/api/marks/submit', tokChithra, payload('SUB_SH_HOD', 'C_SH_CSE_1', 'FAC_OTHER', 'STU2', 'save'));
    const s12 = state.marks_sessions.find((s) => s.id === r12.body.sessionId);
    check(r12.status === 200 && s12.staff_id === 'FAC_OTHER', '12. S&H HOD FAC002 saves S&H subject assigned to FAC_OTHER -> allowed', JSON.stringify(r12));

    // 13. Unauthorized staffId spoofing is denied
    const r13 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_CSE_OWN', 'C_SH_CSE_1', 'FAC_OTHER', 'STU2', 'save'));
    check(r13.status === 403, '13. Unauthorized staffId spoofing (FAC_OTHER on non-coordinated class) -> denied (403)', JSON.stringify(r13));

    // 14. I Year UG, semester 2 -> allowed
    const r14 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_IT_SEM2_THISHA', 'C_SH_IT_SEM2', 'S_THISHA', 'STU3', 'save'));
    check(r14.status === 200 && r14.body.success, '14. I Year UG, semester 2 -> allowed', JSON.stringify(r14));

    // 15. PG class with semester 1 (even with year_label=I) -> denied
    const r15 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_PG_THISHA', 'CL_1795140566', 'S_THISHA', 'STU2', 'save'));
    check(r15.status === 403, '15. PG class with semester 1 -> denied (403)', JSON.stringify(r15));

    // 16. Missing year_label (even with semester 1 and "I Year" in name) -> denied
    const r16 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_MISSING_YEAR', 'C_MISSING_YEAR', 'S_THISHA', 'STU2', 'save'));
    check(r16.status === 403, '16. Missing year_label -> denied (403)', JSON.stringify(r16));

    // 17. Unexpected year_label ('1ST') -> denied
    const r17 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_BAD_YEAR', 'C_BAD_YEAR', 'S_THISHA', 'STU2', 'save'));
    check(r17.status === 403, '17. Unexpected year_label (1ST) -> denied (403)', JSON.stringify(r17));

    // 18. I Year with semester 3 -> denied
    const r18 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_BAD_SEM3', 'C_BAD_SEM3', 'S_THISHA', 'STU2', 'save'));
    check(r18.status === 403, '18. I Year with semester 3 -> denied (403)', JSON.stringify(r18));

    // 19. I Year with invalid semester ('abc') -> denied
    const r19 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_BAD_SEM_STR', 'C_BAD_SEM_STR', 'S_THISHA', 'STU2', 'save'));
    check(r19.status === 403, '19. I Year with invalid semester -> denied (403)', JSON.stringify(r19));

    // 20. I Year UG with missing semester -> allowed (verified year_label='I' and UG)
    const r20 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_MISSING_SEM', 'C_MISSING_SEM', 'S_THISHA', 'STU2', 'save'));
    check(r20.status === 200 && r20.body.success, '20. I Year UG with missing semester -> allowed', JSON.stringify(r20));

    // 21. Missing class metadata (targetClass === null) -> denied
    const r21 = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_MISSING_CLASS', 'C_NONEXISTENT', 'S_THISHA', 'STU2', 'save'));
    check(r21.status === 403 || r21.status === 400, '21. Missing class metadata -> denied', JSON.stringify(r21));

    // 22. Unregistered PG class with year_label='I' and semester=1 or 2 -> denied
    const r22a = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_UNREG_PG_1', 'CL_UNREG_PG_1', 'S_THISHA', 'STU4', 'save'));
    check(r22a.status === 403, '22a. Unregistered PG class (M.E., year_label=I, sem=1) -> denied (403)', JSON.stringify(r22a));
    const r22b = await reqApi('POST', '/api/marks/submit', tokThisha, payload('SUB_UNREG_PG_2', 'CL_UNREG_PG_2', 'S_THISHA', 'STU2', 'save'));
    check(r22b.status === 403, '22b. Unregistered PG class (M.Tech, year_label=I, sem=2) -> denied (403)', JSON.stringify(r22b));

    // 23. All 8 actual production I Year classes recognized as I Year UG classes
    const prod8 = [
      ['SUB_SH_AIDS_1', 'C_SH_AIDS_1'],
      ['SUB_SH_CIVIL_1', 'C_SH_CIVIL_1'],
      ['SUB_SH_CSE_A_1', 'C_SH_CSE_A_1'],
      ['SUB_SH_CSE_B_1', 'C_SH_CSE_B_1'],
      ['SUB_ECE_OWN', 'C_SH_ECE_1'],
      ['SUB_SH_EEE_1', 'C_SH_EEE_1'],
      ['SUB_IT_OWN', 'C_SH_IT_1'],
      ['SUB_MECH_OWN', 'C_SH_MECH_1'],
    ];
    for (const [subId, clsId] of prod8) {
      const pProd = payload(subId, clsId, 'S_THISHA', 'STU1', 'save');
      pProd.sessionLabel = 'internal2';
      const rProd = await reqApi('POST', '/api/marks/submit', tokThisha, pProd);
      check(rProd.status === 200 && rProd.body.success, `23. Production I Year UG class ${clsId} -> allowed`, JSON.stringify(rProd));
    }

    console.log(`\nSummary: ${passedTests}/${totalTests} passed`);
  } finally {
    server.close();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
