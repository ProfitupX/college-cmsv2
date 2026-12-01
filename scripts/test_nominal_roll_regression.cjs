/**
 * test_nominal_roll_regression.cjs
 * Regression & security tests for GET /api/students/nominal-roll
 */
const express = require('../server/node_modules/express');
const http = require('http');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_test_auth_secret_minimum_32_characters_for_isolation_key!';
const dotenv = require('../server/node_modules/dotenv');
dotenv.config = () => ({ parsed: {} });
const mysql = require('../server/node_modules/mysql2/promise');
mysql.createPool = () => { throw new Error('Live DB disabled'); };

const studentsRoutes = require('../server/routes/students.js').default || require('../server/routes/students.js');
const statsRoutes = require('../server/routes/stats.js').default || require('../server/routes/stats.js');
const db = require('../server/db.js').default || require('../server/db.js');
const { generateAuthToken, computePasswordFingerprint } = require('../server/routes/auth.js');

let passed = 0;
let total = 0;
function check(cond, name, detail = '') {
  total++;
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    console.error(`  [FAIL] ${name} ${detail}`);
    throw new Error(`Failed: ${name} ${detail}`);
  }
}

async function run() {
  const pwHash = 'hashed_pw';
  const pwf = computePasswordFingerprint(pwHash);

  const state = {
    staffs: [
      { id: 'STAFF_PRIN', name: 'Principal', role: 'principal', department: 'College Administration', email: 'prin@nscet.org', password: pwHash, is_active: 1 },
      { id: 'STAFF_VP', name: 'Vice Principal', role: 'vice_principal', department: 'College Administration', email: 'vp@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CSE_HOD', name: 'Dr. CSE HOD', role: 'hod', department: 'Computer Science and Engineering', email: 'csehod@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC014', name: 'Dr. J. Mathalai Raj', role: 'hod', department: 'Computer Science and Engineering', email: 'mathalairaj@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CIVIL_HOD', name: 'Dr. Civil HOD', role: 'hod', department: 'Civil Engineering', email: 'civilhod@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC002', name: 'Dr. C. Chithra', role: 'hod', department: 'Science and Humanities', email: 'chithra@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_ORD', name: 'Prof. Faculty', role: 'faculty', department: 'Computer Science and Engineering', email: 'fac@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_INCHARGE', name: 'Prof. Incharge', role: 'faculty', class_role: 'Class In-charge', department: 'Computer Science and Engineering', email: 'ic@nscet.org', password: pwHash, is_active: 1 },
    ],
    appointments: [
      { id: 1, staff_id: 'FAC_CSE_HOD', department_code: 'CSE', department_name: 'Computer Science and Engineering', is_active: 1, effective_from: '2025-01-01', effective_to: null },
      { id: 2, staff_id: 'FAC_CIVIL_HOD', department_code: 'CIVIL', department_name: 'Civil Engineering', is_active: 1, effective_from: '2025-01-01', effective_to: null },
      { id: 3, staff_id: 'FAC002', department_code: 'S&H', department_name: 'Science and Humanities', is_active: 1, effective_from: '2025-01-01', effective_to: null },
    ],
    classes: [
      { id: 'C_SH_CSE_A_1', name: 'I Year CSE A', department: 'Science and Humanities', year_label: 'I', semester: 1, section: 'A', academic_year: '2026-2027', batch: '2026-2030' },
      { id: 'C_SH_CSE_B_1', name: 'I Year CSE B', department: 'Science and Humanities', year_label: 'I', semester: 1, section: 'B', academic_year: '2026-2027', batch: '2026-2030' },
      { id: 'CL_CSE_II', name: 'CSE - II Year - III Sem', department: 'Computer Science and Engineering', year_label: 'II', semester: 3, section: 'A', academic_year: '2026-2027', batch: '2025-2029' },
      { id: 'CL_CIVIL_III', name: 'CIVIL - III Year - V Sem', department: 'Civil Engineering', year_label: 'III', semester: 5, section: 'A', academic_year: '2026-2027', batch: '2024-2028' },
      { id: 'CL_1794306342', name: 'M.E. CSE - I Year', department: 'Computer Science and Engineering', year_label: 'I', semester: 1, section: 'A', academic_year: '2026-2027', batch: '2026-2028' },
      { id: 'CL_1794909933', name: 'M.E. Structural Engineering - I Year', department: 'Civil Engineering', year_label: 'I', semester: 1, section: 'A', academic_year: '2026-2027', batch: '2026-2028' },
    ],
    students: [
      { id: 'R001', s_no: 1, roll_no: '921026104001', name: 'Arun FirstYear A', class_id: 'C_SH_CSE_A_1' },
      { id: 'R002', s_no: 2, roll_no: '921026104051', name: 'Bala FirstYear B', class_id: 'C_SH_CSE_B_1' },
      { id: 'R003', s_no: 1, roll_no: '921025104001', name: 'Charan UG CSE', class_id: 'CL_CSE_II' },
      { id: 'R004', s_no: 1, roll_no: '921024103001', name: 'Divya UG Civil', class_id: 'CL_CIVIL_III' },
      { id: 'R005', s_no: 1, roll_no: '921026405001', name: 'Eswar PG CSE', class_id: 'CL_1794306342' },
      { id: 'R006', s_no: 1, roll_no: '921026413001', name: 'Farhan PG Civil', class_id: 'CL_1794909933' },
    ],
    hasGenderColumn: false,
    hasAppointmentTable: true,
    simulateDbError: false,
  };

  async function mockExecute(sql, params = []) {
    const q = sql.trim();
    if (q.includes('department_hod_appointments')) {
      if (state.simulateDbError) {
        throw Object.assign(new Error('Simulated DB connection failure'), { code: 'ECONNREFUSED', errno: 2002 });
      }
      if (!state.hasAppointmentTable) {
        throw Object.assign(new Error("Table 'college_cms.department_hod_appointments' doesn't exist"), { code: 'ER_NO_SUCH_TABLE', errno: 1146, sqlState: '42S02' });
      }
    }
    if (q.startsWith("SHOW COLUMNS FROM students LIKE 'gender'")) {
      return [state.hasGenderColumn ? [{ Field: 'gender' }] : [], []];
    }
    if (q.startsWith('SHOW COLUMNS FROM staffs')) {
      return [[{ Field: 'id' }, { Field: 'name' }, { Field: 'role' }, { Field: 'department' }, { Field: 'password' }, { Field: 'is_active' }], []];
    }
    if (q.includes('FROM staffs WHERE id = ? LIMIT 1')) {
      return [state.staffs.filter(s => s.id === params[0]), []];
    }
    if (q.includes('FROM staffs WHERE id = ?')) {
      const [uid, rawUid, email] = params;
      return [state.staffs.filter(s => s.id === uid || (s.id === 'FAC002' && rawUid === 'S_CHITRA') || s.email.toLowerCase() === String(email || '').toLowerCase()), []];
    }
    if (q.includes('FROM department_hod_appointments dha')) {
      const deptCode = params[0];
      return [state.appointments.filter(a => a.is_active === 1 && a.department_code === deptCode).map(a => ({ ...state.staffs.find(s => s.id === a.staff_id), staff_is_active: 1, appt_is_active: 1, effective_from: a.effective_from, effective_to: a.effective_to })), []];
    }
    if (q.includes('FROM department_hod_appointments')) {
      return [state.appointments.filter(a => a.department_code === params[0]).map(a => ({ id: a.id })), []];
    }
    if (q.includes('FROM classes')) {
      return [state.classes, []];
    }
    if (q.includes('FROM students') && q.includes('WHERE class_id IN')) {
      const allowed = new Set(params.map(p => String(p).trim().toUpperCase()));
      const matched = state.students.filter(st => allowed.has(String(st.class_id).trim().toUpperCase()));
      return [[...matched, ...(state.extraUnmatchedStudents || [])], []];
    }
    return [[], []];
  }

  db.execute = mockExecute;
  db.query = mockExecute;

  const app = express();
  app.use(express.json());
  app.use('/api/students', studentsRoutes);
  app.use('/api/stats', statsRoutes);

  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  function reqGet(urlPath, token) {
    return new Promise((resolve, reject) => {
      const r = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      }, res => {
        let out = '';
        res.on('data', c => (out += c));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out || '{}') }));
      });
      r.on('error', reject);
      r.end();
    });
  }

  const tokPrin = generateAuthToken({ id: 'STAFF_PRIN', role: 'principal', department: 'College Administration', pwf });
  const tokVp = generateAuthToken({ id: 'STAFF_VP', role: 'vice_principal', department: 'College Administration', pwf });
  const tokCseHod = generateAuthToken({ id: 'FAC_CSE_HOD', role: 'hod', department: 'Computer Science and Engineering', pwf });
  const tokFac014 = generateAuthToken({ id: 'FAC014', role: 'hod', department: 'Computer Science and Engineering', pwf });
  const tokCivilHod = generateAuthToken({ id: 'FAC_CIVIL_HOD', role: 'hod', department: 'Civil Engineering', pwf });
  const tokShHod = generateAuthToken({ id: 'FAC002', role: 'hod', department: 'Science and Humanities', pwf });
  const tokFac = generateAuthToken({ id: 'FAC_ORD', role: 'faculty', department: 'Computer Science and Engineering', pwf });
  const tokIncharge = generateAuthToken({ id: 'FAC_INCHARGE', role: 'faculty', department: 'Computer Science and Engineering', pwf });

  try {
    // 1 & 2. Principal & VP identical college-wide access (6 students: 4 UG + 2 PG)
    const rPrin = await reqGet('/api/students/nominal-roll', tokPrin);
    const rVp = await reqGet('/api/students/nominal-roll', tokVp);
    check(rPrin.status === 200 && rPrin.body.scope === 'COLLEGE_WIDE' && rPrin.body.students.length === 6 && rPrin.body.ugNominalRoll.length === 4 && rPrin.body.pgNominalRoll.length === 2, '1. Principal sees all 6 students (4 UG + 2 PG)', JSON.stringify(rPrin.body.strengthSummary));
    check(rVp.status === 200 && JSON.stringify(rVp.body.students) === JSON.stringify(rPrin.body.students), '2. Vice Principal has identical nominal roll parity with Principal');

    // 3. CSE HOD sees ONLY CSE UG + M.E. CSE PG (2 students)
    const rCse = await reqGet('/api/students/nominal-roll', tokCseHod);
    check(
      rCse.status === 200 &&
      rCse.body.scope === 'DEPARTMENT_SCOPED' &&
      rCse.body.students.length === 2 &&
      rCse.body.ugNominalRoll.every(s => s.classId === 'CL_CSE_II') &&
      rCse.body.pgNominalRoll.every(s => s.classId === 'CL_1794306342'),
      '3. CSE HOD sees only CSE UG + M.E. CSE PG',
      JSON.stringify(rCse.body.students)
    );

    // 4. Civil HOD sees ONLY Civil UG + M.E. SE PG (2 students)
    const rCiv = await reqGet('/api/students/nominal-roll', tokCivilHod);
    check(
      rCiv.status === 200 &&
      rCiv.body.students.length === 2 &&
      rCiv.body.ugNominalRoll.every(s => s.classId === 'CL_CIVIL_III') &&
      rCiv.body.pgNominalRoll.every(s => s.classId === 'CL_1794909933'),
      '4. Civil HOD sees only Civil UG + M.E. SE PG',
      JSON.stringify(rCiv.body.students)
    );

    // 5. S&H HOD sees ONLY First Year UG (I CSE A & I CSE B separate)
    const rSh = await reqGet('/api/students/nominal-roll', tokShHod);
    check(
      rSh.status === 200 &&
      rSh.body.ugNominalRoll.length === 2 &&
      rSh.body.pgNominalRoll.length === 0 &&
      rSh.body.classes.length === 2,
      '5. S&H HOD sees First Year UG sections separately with 0 PG',
      JSON.stringify(rSh.body.students)
    );

    // 6. Cross-department tampering rejected with 403
    const rTamperDept = await reqGet('/api/students/nominal-roll?department=Civil%20Engineering', tokCseHod);
    check(rTamperDept.status === 403, '6a. CSE HOD tampering department query param -> 403', JSON.stringify(rTamperDept));
    const rTamperCls = await reqGet('/api/students/nominal-roll?classId=CL_CIVIL_III', tokCseHod);
    check(rTamperCls.status === 403, '6b. CSE HOD tampering classId query param -> 403', JSON.stringify(rTamperCls));

    // 7. Faculty & Unauthenticated denied
    const rFac = await reqGet('/api/students/nominal-roll', tokFac);
    check(rFac.status === 403, '7a. Ordinary faculty denied (403)', JSON.stringify(rFac));
    const rUnauth = await reqGet('/api/students/nominal-roll', null);
    check(rUnauth.status === 401, '7b. Unauthenticated request denied (401)', JSON.stringify(rUnauth));

    // 8. Search by register number
    const rSearch = await reqGet('/api/students/nominal-roll?search=921026413001', tokPrin);
    check(rSearch.status === 200 && rSearch.body.students.length === 1 && rSearch.body.students[0].name === 'Farhan PG Civil', '8. Search by register number returns exact student');

    // 9. Roll Number removed & Gender defaults to 'Not Available' when column absent
    check(
      rPrin.body.students.every(s => !('rollNumber' in s) && s.gender === 'Not Available'),
      '9a. Roll Number absent and Gender defaults to Not Available when DB column missing'
    );

    // 9b. When DB gender column exists, use exact DB value and fallback to Not Available when null
    state.hasGenderColumn = true;
    state.students[0].gender = 'Male';
    state.students[3].gender = 'Female';
    const rGender = await reqGet('/api/students/nominal-roll', tokPrin);
    const sArun = rGender.body.students.find(s => s.id === 'R001');
    const sDivya = rGender.body.students.find(s => s.id === 'R004');
    const sBala = rGender.body.students.find(s => s.id === 'R002');
    check(
      sArun?.gender === 'Male' && sDivya?.gender === 'Female' && sBala?.gender === 'Not Available',
      '9b. Gender uses authoritative DB field and falls back to Not Available when null'
    );

    // 10. Student Strength KPI counts (Principal, VP, HODs, Faculty denied)
    const rStrPrin = await reqGet('/api/stats/student-strength', tokPrin);
    const rStrVp = await reqGet('/api/stats/student-strength', tokVp);
    check(
      rStrPrin.status === 200 &&
      rStrPrin.body.ugStudents === 2 &&
      rStrPrin.body.firstYearStudents === 2 &&
      rStrPrin.body.pgStudents === 2 &&
      rStrPrin.body.overallStudents === 6 &&
      rStrPrin.body.overallStudents === rStrPrin.body.ugStudents + rStrPrin.body.firstYearStudents + rStrPrin.body.pgStudents,
      '10a. Principal Student Strength KPI counts match non-overlapping UG(2)+FY(2)+PG(2)=6',
      JSON.stringify(rStrPrin.body)
    );
    check(
      rStrVp.status === 200 && JSON.stringify(rStrVp.body) === JSON.stringify(rStrPrin.body),
      '10b. Vice Principal Student Strength KPI parity with Principal'
    );

    const rStrCse = await reqGet('/api/stats/student-strength', tokCseHod);
    check(
      rStrCse.status === 200 &&
      rStrCse.body.scope === 'DEPARTMENT_SCOPED' &&
      rStrCse.body.ugStudents === 1 &&
      rStrCse.body.firstYearStudents === 0 &&
      rStrCse.body.pgStudents === 1 &&
      rStrCse.body.overallStudents === 2 &&
      rStrCse.body.hasPgProgrammes === true,
      '10c. CSE HOD Student Strength scoped to CSE UG(1)+PG(1)=2',
      JSON.stringify(rStrCse.body)
    );

    const rStrSh = await reqGet('/api/stats/student-strength', tokShHod);
    check(
      rStrSh.status === 200 &&
      rStrSh.body.ugStudents === 0 &&
      rStrSh.body.firstYearStudents === 2 &&
      rStrSh.body.pgStudents === 0 &&
      rStrSh.body.overallStudents === 2 &&
      rStrSh.body.hasPgProgrammes === false,
      '10d. S&H HOD Student Strength scoped to First Year(2), 0 PG',
      JSON.stringify(rStrSh.body)
    );

    const rStrFac = await reqGet('/api/stats/student-strength', tokFac);
    check(rStrFac.status === 403, '10e. Ordinary faculty denied access to student-strength (403)');

    // 11. Case 1 strict appointment check: FAC014 denied when appointment table exists with FAC_CSE_HOD active
    const rFac014Strict = await reqGet('/api/students/nominal-roll', tokFac014);
    check(rFac014Strict.status === 403, '11. Case 1: Secondary CSE HOD FAC014 denied (403) when appointment table exists');

    // 12. Case 2 missing department_hod_appointments (errno 1146): FAC002 & FAC014 allowed for own dept only
    state.hasAppointmentTable = false;
    const rShNoTable = await reqGet('/api/students/nominal-roll', tokShHod);
    const rShStrNoTable = await reqGet('/api/stats/student-strength', tokShHod);
    check(
      rShNoTable.status === 200 && rShNoTable.body.ugNominalRoll.length === 2 && rShNoTable.body.pgNominalRoll.length === 0 &&
      rShStrNoTable.status === 200 && rShStrNoTable.body.firstYearStudents === 2 && rShStrNoTable.body.overallStudents === 2,
      '12a. Case 2 (errno 1146): FAC002 (S&H HOD) allowed S&H nominal roll & student strength',
      JSON.stringify({ nom: rShNoTable.status, str: rShStrNoTable.body })
    );

    const rFac014NoTable = await reqGet('/api/students/nominal-roll', tokFac014);
    const rFac014StrNoTable = await reqGet('/api/stats/student-strength', tokFac014);
    check(
      rFac014NoTable.status === 200 && rFac014NoTable.body.students.length === 2 &&
      rFac014StrNoTable.status === 200 && rFac014StrNoTable.body.ugStudents === 1 && rFac014StrNoTable.body.pgStudents === 1,
      '12b. Case 2 (errno 1146): FAC014 (CSE HOD) allowed CSE nominal roll & student strength',
      JSON.stringify({ nom: rFac014NoTable.status, str: rFac014StrNoTable.body })
    );

    const rShTamper = await reqGet('/api/students/nominal-roll?department=Computer%20Science%20and%20Engineering', tokShHod);
    const rCseTamper = await reqGet('/api/students/nominal-roll?department=Civil%20Engineering', tokFac014);
    check(rShTamper.status === 403 && rCseTamper.status === 403, '12c. Case 2: Cross-department tampering still rejected (403)');

    const rFacNoTable = await reqGet('/api/students/nominal-roll', tokFac);
    const rIcNoTable = await reqGet('/api/students/nominal-roll', tokIncharge);
    const rIcStrNoTable = await reqGet('/api/stats/student-strength', tokIncharge);
    check(
      rFacNoTable.status === 403 && rIcNoTable.status === 403 && rIcStrNoTable.status === 403,
      '12d. Case 2: Ordinary faculty and Class In-charge still denied (403)'
    );

    // 13. Non-1146 DB errors must fail closed (never fall back)
    state.simulateDbError = true;
    const rDbErr = await reqGet('/api/students/nominal-roll', tokShHod);
    check(rDbErr.status === 500, '13. Non-1146 DB error fails closed (500, never grants access)');
    state.simulateDbError = false;
    state.hasAppointmentTable = true;

    // 14. Synthetic case/whitespace class_id & unmatched class_id diagnostics
    const origClassId = state.students[2].class_id;
    state.students[2].class_id = ' cl_cse_ii ';
    state.extraUnmatchedStudents = [
      { id: 'R999', s_no: 99, roll_no: '921025104999', name: 'Orphan Class Student', class_id: 'CL_MISSING_999' }
    ];
    const rCaseNom = await reqGet('/api/students/nominal-roll', tokPrin);
    const rCaseStr = await reqGet('/api/stats/student-strength', tokPrin);
    check(
      rCaseNom.status === 200 &&
      rCaseNom.body.students.length === 6 &&
      rCaseNom.body.students.some(s => s.id === 'R003' && s.classId === 'CL_CSE_II') &&
      rCaseNom.body.diagnostics?.unmatchedClassCount === 1 &&
      rCaseNom.body.diagnostics?.unmatchedClassIds?.includes('CL_MISSING_999'),
      '14a. Case/whitespace class_id matched and unmatched class_id reported diagnostically without 500',
      JSON.stringify({ len: rCaseNom.body.students?.length, diag: rCaseNom.body.diagnostics })
    );
    check(
      rCaseStr.status === 200 && rCaseStr.body.overallStudents === 6,
      '14b. studentStrength normalizes case/whitespace class_id consistently (overall=6)',
      JSON.stringify(rCaseStr.body)
    );
    state.students[2].class_id = origClassId;
    state.extraUnmatchedStudents = [];

    console.log(`\nSummary: ${passed}/${total} passed`);
  } finally {
    server.close();
  }
}

run().then(() => process.exit(0)).catch(err => {
  console.error(err);
  process.exit(1);
});
