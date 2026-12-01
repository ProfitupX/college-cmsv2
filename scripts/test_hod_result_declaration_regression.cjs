/**
 * test_hod_result_declaration_regression.cjs
 * Comprehensive regression tests for HOD Result Declaration, Locked-Session Gate,
 * 50-Mark Pass Threshold Boundaries (R-2021/R-2025 IA1/IA2), Re-declaration,
 * and Published-Only Principal/VP Aggregation.
 */
const express = require('../server/node_modules/express');
const http = require('http');
const fs = require('fs');
const path = require('path');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_test_auth_secret_minimum_32_characters_for_isolation_key!';
const dotenv = require('../server/node_modules/dotenv');
dotenv.config = () => ({ parsed: {} });
const mysql = require('../server/node_modules/mysql2/promise');
mysql.createPool = () => { throw new Error('Live DB disabled'); };

const declarationsModule = require('../server/routes/declarations.js');
const declarationsRoutes = declarationsModule.default || declarationsModule;
const { evaluateSubjectSnapshot, isSubjectEligibleForDeclaration } = declarationsModule;
const statsRoutes = require('../server/routes/stats.js').default || require('../server/routes/stats.js');
const marksRoutes = require('../server/routes/marks.js').default || require('../server/routes/marks.js');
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

  // 1. Unit tests for 50-mark boundary and subject eligibility across all 4 datasets
  for (const reg of ['2021', '2025']) {
    for (const sl of ['internal1', 'internal2']) {
      const snap = evaluateSubjectSnapshot({
        subject: { id: 'S1', code: 'CS101', name: 'Sub', type: 'Theory', department: 'Computer Science and Engineering' },
        classObj: { id: 'C1', name: 'II CSE', department: 'Computer Science and Engineering', year_label: 'II', semester: 3, academic_year: '2026-2027' },
        sessionLabel: sl,
        regulation: reg,
        students: [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }, { id: '5' }],
        attRows: [
          { student_id: '1', internal_exam_mark: '50' },     // PASS (exact 50)
          { student_id: '2', internal_exam_mark: '49.99' },  // FAIL
          { student_id: '3', internal_exam_mark: '0' },      // FAIL
          { student_id: '4', internal_exam_mark: 'AB' },     // Absent + FAIL
          { student_id: '5', internal_exam_mark: null }      // Not entered + FAIL
        ],
        sessionUpdatedAt: '2026-12-01T00:00:00Z'
      });
      check(
        snap.passedCount === 1 && snap.failedCount === 4 && snap.appearedCount === 3 && snap.absentCount === 1 && snap.notEnteredCount === 1,
        `Threshold boundary R-${reg} ${sl}: 50=PASS, 49.99=FAIL, 0=FAIL, AB=Absent/FAIL`
      );
    }
  }

  check(isSubjectEligibleForDeclaration({ type: 'Theory' }) === true, 'Eligibility: Theory -> true');
  check(isSubjectEligibleForDeclaration({ type: 'Theory-cum-Lab' }) === true, 'Eligibility: Theory-cum-Lab -> true');
  check(isSubjectEligibleForDeclaration({ type: 'Theory Cum Lab' }) === true, 'Eligibility: Theory Cum Lab -> true');
  check(isSubjectEligibleForDeclaration({ type: 'Practical' }) === false, 'Eligibility: Practical -> false');
  check(isSubjectEligibleForDeclaration({ type: 'Skill' }) === false, 'Eligibility: Skill -> false');
  check(isSubjectEligibleForDeclaration({ type: 'Other' }) === false, 'Eligibility: Other -> false');

  // 2. Integration tests with in-memory DB emulation
  const state = {
    staffs: [
      { id: 'FAC_CSE_HOD', name: 'Dr. CSE HOD', role: 'hod', department: 'Computer Science and Engineering', email: 'csehod@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC002', name: 'Dr. C. Chithra', role: 'hod', department: 'Science and Humanities', email: 'chithra@nscet.org', password: pwHash, is_active: 1 },
      { id: 'FAC_CSE_1', name: 'Prof. CSE', role: 'faculty', department: 'Computer Science and Engineering', email: 'cse1@nscet.org', password: pwHash, is_active: 1 },
      { id: 'STAFF_PRIN', name: 'Principal', role: 'principal', department: 'College Administration', email: 'prin@nscet.org', password: pwHash, is_active: 1 },
      { id: 'STAFF_VP', name: 'Vice Principal', role: 'vice_principal', department: 'College Administration', email: 'vp@nscet.org', password: pwHash, is_active: 1 },
    ],
    appointments: [
      { id: 1, staff_id: 'FAC_CSE_HOD', department_code: 'CSE', department_name: 'Computer Science and Engineering', is_active: 1, effective_from: '2025-01-01', effective_to: null },
      { id: 2, staff_id: 'FAC002', department_code: 'S&H', department_name: 'Science and Humanities', is_active: 1, effective_from: '2025-01-01', effective_to: null },
    ],
    classes: [
      { id: 'CL_CSE_II', name: 'CSE - II Year - III Sem', department: 'Computer Science and Engineering', year_label: 'II', semester: 3, section: 'A', batch: '2025-2029', academic_year: '2026-2027' },
      { id: 'CL006', name: 'MECH - II Year - III Sem', department: 'Mechanical Engineering', year_label: 'II', semester: 3, section: 'A', batch: '2025-2029', academic_year: '2026-2027' },
      { id: 'CL_MECH_III', name: 'MECH - III Year - V Sem', department: 'Mechanical Engineering', year_label: 'III', semester: 5, section: 'A', batch: '2024-2028', academic_year: '2026-2027' },
      { id: 'CL_MECH_IV', name: 'MECH - IV Year - VII Sem', department: 'Mechanical Engineering', year_label: 'IV', semester: 7, section: 'A', batch: '2023-2027', academic_year: '2026-2027' },
      { id: 'CL_1794909933', name: 'M.E. Structural Engineering - I Year', department: 'Civil Engineering', year_label: 'I', semester: 1, section: 'A', batch: '2026-2028', academic_year: '2026-2027' },
      { id: 'C_SH_CSE_A_1', name: 'I Year CSE A', department: 'Science and Humanities', year_label: 'I', semester: 1, section: 'A', batch: '2026-2030', academic_year: '2026-2027' },
      { id: 'C_SH_CSE_B_1', name: 'I Year CSE B', department: 'Science and Humanities', year_label: 'I', semester: 1, section: 'B', batch: '2026-2030', academic_year: '2026-2027' },
    ],
    subjects: [
      { id: 'SUB_CSE_TH', code: 'CS25301', name: 'Data Structures', type: 'Theory', department: 'Computer Science and Engineering', class_id: 'CL_CSE_II', faculty_id: 'FAC_CSE_1' },
      { id: 'SUB_CSE_DRAFT', code: 'CS25302', name: 'Operating Systems', type: 'Theory', department: 'Computer Science and Engineering', class_id: 'CL_CSE_II', faculty_id: 'FAC_CSE_1' },
      { id: 'SUB_CSE_LAB', code: 'CS25303', name: 'DS Lab', type: 'Practical', department: 'Computer Science and Engineering', class_id: 'CL_CSE_II', faculty_id: 'FAC_CSE_1' },
      { id: 'SUB_SH_A', code: 'MA25C01', name: 'Maths (CSE-A)', type: 'Theory', department: 'Science and Humanities', class_id: 'C_SH_CSE_A_1', faculty_id: 'FAC002' },
      { id: 'SUB_SH_B', code: 'MA25C01', name: 'Maths (CSE-B)', type: 'Theory', department: 'Science and Humanities', class_id: 'C_SH_CSE_B_1', faculty_id: 'FAC002' },
    ],
    students: [
      { id: 'ST1', class_id: 'CL_CSE_II' },
      { id: 'ST2', class_id: 'CL_CSE_II' },
      { id: 'ST3', class_id: 'C_SH_CSE_A_1' },
      { id: 'ST4', class_id: 'C_SH_CSE_B_1' },
    ],
    marks_sessions: [
      { id: 10, subject_id: 'SUB_CSE_TH', class_id: 'CL_CSE_II', staff_id: 'FAC_CSE_1', session_label: 'internal1', status: 'locked', updated_at: new Date('2026-12-01T05:00:00Z') },
      { id: 11, subject_id: 'SUB_CSE_DRAFT', class_id: 'CL_CSE_II', staff_id: 'FAC_CSE_1', session_label: 'internal1', status: 'draft', updated_at: new Date('2026-12-01T05:00:00Z') },
      { id: 12, subject_id: 'SUB_SH_A', class_id: 'C_SH_CSE_A_1', staff_id: 'FAC002', session_label: 'internal1', status: 'locked', updated_at: new Date('2026-12-01T05:00:00Z') },
      { id: 13, subject_id: 'SUB_SH_B', class_id: 'C_SH_CSE_B_1', staff_id: 'FAC002', session_label: 'internal1', status: 'locked', updated_at: new Date('2026-12-01T05:00:00Z') },
    ],
    session_attendance: [
      { session_id: 10, student_id: 'ST1', internal_exam_mark: '50' },
      { session_id: 10, student_id: 'ST2', internal_exam_mark: '49.99' },
      { session_id: 12, student_id: 'ST3', internal_exam_mark: '80' },
      { session_id: 13, student_id: 'ST4', internal_exam_mark: '30' },
    ],
    hod_result_declarations: [],
    hod_declaration_subjects: [],
    hod_declaration_audit_logs: [],
    nextDeclId: 1,
    nextDeclSubId: 1,
    nextAuditId: 1,
  };

  async function mockExecute(sql, params = []) {
    const q = sql.trim();
    if (q.startsWith('SHOW COLUMNS FROM staffs')) {
      return [[{ Field: 'id' }, { Field: 'name' }, { Field: 'role' }, { Field: 'department' }, { Field: 'password' }, { Field: 'is_active' }], []];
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
    if (q.includes('FROM subjects WHERE id = ? LIMIT 1')) {
      return [state.subjects.filter(s => s.id === params[0]), []];
    }
    if (q.includes('FROM classes WHERE id = ? LIMIT 1')) {
      return [state.classes.filter(c => c.id === params[0]), []];
    }
    if (q.includes('FROM marks_sessions') && q.includes('WHERE subject_id = ? AND class_id = ? AND session_label = ?')) {
      return [state.marks_sessions.filter(m => m.subject_id === params[0] && m.class_id === params[1] && m.session_label === params[2]), []];
    }
    if (q.includes('FROM marks_sessions ms') && q.includes('LEFT JOIN subjects s')) {
      const m = state.marks_sessions.find(x => Number(x.id) === Number(params[0]));
      if (!m) return [[], []];
      const s = state.subjects.find(x => x.id === m.subject_id);
      return [[{ ...m, code: s.code, name: s.name, sub_dept: s.department, sub_class_id: s.class_id, sub_faculty_id: s.faculty_id }], []];
    }
    if (q.includes('UPDATE marks_sessions SET status = \'draft\'')) {
      const m = state.marks_sessions.find(x => Number(x.id) === Number(params[0]));
      if (m) { m.status = 'draft'; m.updated_at = new Date(); }
      return [{ affectedRows: m ? 1 : 0 }, []];
    }
    if (q.includes('FROM students WHERE class_id = ?')) {
      return [state.students.filter(s => s.class_id === params[0]), []];
    }
    if (q.includes('FROM session_attendance WHERE session_id = ?')) {
      return [state.session_attendance.filter(a => Number(a.session_id) === Number(params[0])), []];
    }
    if (q.includes('FROM hod_declaration_subjects') && q.includes('WHERE subject_id = ? AND class_id = ? AND session_label = ? AND is_active = 1')) {
      return [state.hod_declaration_subjects.filter(d => d.subject_id === params[0] && d.class_id === params[1] && d.session_label === params[2] && d.is_active === 1), []];
    }
    if (q.startsWith('INSERT INTO hod_result_declarations')) {
      const id = state.nextDeclId++;
      state.hod_result_declarations.push({ id, department: params[0], session_label: params[1], regulation: params[2], academic_year: params[3], declared_by_staff_id: params[4], declared_by_name: params[5], subject_count: params[6], remarks: params[7] });
      return [{ insertId: id }, []];
    }
    if (q.startsWith('UPDATE hod_declaration_subjects') && q.includes("publication_status = 'superseded'")) {
      const row = state.hod_declaration_subjects.find(d => d.id === params[0]);
      if (row) { row.is_active = null; row.publication_status = 'superseded'; }
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith('UPDATE hod_declaration_subjects') && q.includes("publication_status = 'redeclaration_required'")) {
      const row = state.hod_declaration_subjects.find(d => d.id === params[0]);
      if (row) { row.publication_status = 'redeclaration_required'; }
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith('INSERT INTO hod_declaration_subjects')) {
      const id = state.nextDeclSubId++;
      state.hod_declaration_subjects.push({
        id,
        declaration_id: params[0],
        subject_id: params[1],
        class_id: params[2],
        session_id: params[3],
        session_label: params[4],
        regulation: params[5],
        department: params[6],
        publication_status: 'published',
        is_active: 1,
        snapshot_version: params[7],
        source_updated_at: params[8],
        snapshot_json: params[9],
        published_at: new Date().toISOString()
      });
      return [{ insertId: id }, []];
    }
    if (q.startsWith('INSERT INTO hod_declaration_audit_logs')) {
      state.hod_declaration_audit_logs.push({ id: state.nextAuditId++, declaration_id: params[0], subject_id: params[1], class_id: params[2], session_label: params[3], regulation: params[4], department: params[5], actor_staff_id: params[6], previous_status: params[8], new_status: params[9], snapshot_version: params[10], reason: params[11] });
      return [{ insertId: state.nextAuditId }, []];
    }
    if (q.includes('FROM hod_declaration_subjects hds')) {
      const sl = params[0];
      const reg = params[1];
      return [state.hod_declaration_subjects.filter(d => d.session_label === sl && d.is_active === 1 && (!reg || d.regulation === reg)), []];
    }
    if (q.includes('FROM classes c') && q.includes('LEFT JOIN students s')) {
      return [state.classes.map(c => ({ ...c, student_count: state.students.filter(s => s.class_id === c.id).length })), []];
    }
    return [[], []];
  }

  db.getConnection = async () => ({
    execute: mockExecute,
    query: mockExecute,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });
  db.execute = mockExecute;
  db.query = mockExecute;

  const app = express();
  app.use(express.json());
  app.use('/api/declarations', declarationsRoutes);
  app.use('/api/stats', statsRoutes);
  app.use('/api/marks', marksRoutes);

  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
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
          ...(method !== 'GET' ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          Authorization: `Bearer ${token}`
        }
      }, res => {
        let out = '';
        res.on('data', c => (out += c));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out || '{}') }));
      });
      r.on('error', reject);
      if (method !== 'GET') r.write(data);
      r.end();
    });
  }

  const tokCseHod = generateAuthToken({ id: 'FAC_CSE_HOD', role: 'hod', department: 'Computer Science and Engineering', pwf });
  const tokShHod = generateAuthToken({ id: 'FAC002', role: 'hod', department: 'Science and Humanities', pwf });
  const tokFaculty = generateAuthToken({ id: 'FAC_CSE_1', role: 'faculty', department: 'Computer Science and Engineering', pwf });
  const tokPrin = generateAuthToken({ id: 'STAFF_PRIN', role: 'principal', department: 'College Administration', pwf });
  const tokVp = generateAuthToken({ id: 'STAFF_VP', role: 'vice_principal', department: 'College Administration', pwf });

  try {
    // Draft session cannot be declared
    const rDraft = await reqApi('POST', '/api/declarations/approve', tokCseHod, { sessionLabel: 'internal1', items: [{ subjectId: 'SUB_CSE_DRAFT', classId: 'CL_CSE_II' }] });
    check(rDraft.status === 409, 'Draft session declaration rejected (409)', JSON.stringify(rDraft));

    // Ineligible Practical subject cannot be declared
    const rLab = await reqApi('POST', '/api/declarations/approve', tokCseHod, { sessionLabel: 'internal1', items: [{ subjectId: 'SUB_CSE_LAB', classId: 'CL_CSE_II' }] });
    check(rLab.status === 400, 'Practical subject declaration rejected (400)', JSON.stringify(rLab));

    // Cross-department & role restrictions
    const rFac = await reqApi('POST', '/api/declarations/approve', tokFaculty, { sessionLabel: 'internal1', items: [{ subjectId: 'SUB_CSE_TH', classId: 'CL_CSE_II' }] });
    check(rFac.status === 403, 'Faculty cannot approve declaration (403)', JSON.stringify(rFac));
    const rCross = await reqApi('POST', '/api/declarations/approve', tokCseHod, { sessionLabel: 'internal1', items: [{ subjectId: 'SUB_SH_A', classId: 'C_SH_CSE_A_1' }] });
    check(rCross.status === 403, 'CSE HOD cannot declare First Year S&H subject (403)', JSON.stringify(rCross));

    // Approve locked CSE & S&H subjects (IA1)
    const rCseOk = await reqApi('POST', '/api/declarations/approve', tokCseHod, { sessionLabel: 'internal1', items: [{ subjectId: 'SUB_CSE_TH', classId: 'CL_CSE_II' }] });
    check(rCseOk.status === 200 && rCseOk.body.publishedCount === 1, 'CSE HOD approves locked II Year subject (200)', JSON.stringify(rCseOk));

    const rShOk = await reqApi('POST', '/api/declarations/approve', tokShHod, { sessionLabel: 'internal1', items: [{ subjectId: 'SUB_SH_A', classId: 'C_SH_CSE_A_1' }, { subjectId: 'SUB_SH_B', classId: 'C_SH_CSE_B_1' }] });
    check(rShOk.status === 200 && rShOk.body.publishedCount === 2, 'S&H HOD approves First Year CSE-A & CSE-B separately (200)', JSON.stringify(rShOk));

    // Published-only analysis (Principal & VP get identical output; IA2 remains empty; First Year not double-counted)
    const pIa1 = await reqApi('GET', '/api/stats/published-analysis?sessionLabel=internal1&regulation=2025', tokPrin);
    const vpIa1 = await reqApi('GET', '/api/stats/published-analysis?sessionLabel=internal1&regulation=2025', tokVp);
    check(
      pIa1.status === 200 &&
      JSON.stringify(pIa1.body.summary) === JSON.stringify(vpIa1.body.summary) &&
      pIa1.body.summary.collegeOverall.enrolled === 4 &&
      pIa1.body.summary.collegeOverall.passed === 2 &&
      pIa1.body.summary.collegeOverall.passPercentage === 50 &&
      pIa1.body.firstYearAnalysis.classes.length === 2,
      'Principal & VP share identical published analysis; CSE-A & CSE-B separate; 50% aggregate pass',
      JSON.stringify(pIa1.body.summary)
    );

    const pIa2 = await reqApi('GET', '/api/stats/published-analysis?sessionLabel=internal2&regulation=2025', tokPrin);
    check(pIa2.status === 200 && pIa2.body.summary.collegeOverall.subjectCount === 0, 'IA2 remains isolated with 0 published subjects', JSON.stringify(pIa2.body.summary));

    // Unlock triggers REDECLARATION_REQUIRED while retaining last approved snapshot
    const rUnlock = await reqApi('POST', '/api/marks/unlock-session', tokCseHod, { sessionId: 10 });
    check(rUnlock.status === 200, 'CSE HOD unlocks published session 10', JSON.stringify(rUnlock));

    const pAfterUnlock = await reqApi('GET', '/api/stats/published-analysis?sessionLabel=internal1&regulation=2025', tokPrin);
    check(
      pAfterUnlock.body.summary.collegeOverall.redeclarationPendingCount === 1 &&
      pAfterUnlock.body.summary.collegeOverall.passed === 2,
      'Published dashboard retains last approved snapshot and flags Re-declaration Pending',
      JSON.stringify(pAfterUnlock.body.summary)
    );

    // PG mapping & UI regression checks
    const pgList = pIa1.body.pgAnalysis || [];
    check(pgList.length === 4, 'PG analysis contains exactly 4 programmes (no duplicates)', JSON.stringify(pgList.map(p => p.programmeCode)));
    const meSe = pgList.find(p => p.programmeCode === 'ME_SE');
    check(
      meSe &&
      meSe.parentDepartment === 'Civil Engineering' &&
      meSe.years.length === 2 &&
      meSe.years.every(y => (y.yearLabel === 'I' && String(y.semester) === '1') || (y.yearLabel === 'II' && String(y.semester) === '3')),
      'M.E. Structural Engineering maps strictly to Civil Engineering Year I (Sem 1) & Year II (Sem 3) — no UG MECH sem 5/7',
      JSON.stringify(meSe)
    );

    const prinSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/Dashboard/PrincipalDashboard.jsx'), 'utf8');
    const dashSrc = fs.readFileSync(path.resolve(__dirname, '../src/pages/DashboardPage.jsx'), 'utf8');
    check(!prinSrc.includes('AssessmentStatusCard'), 'PrincipalDashboard.jsx does NOT render AssessmentStatusCard (IA Mark Entry Status removed)');
    check(!prinSrc.includes('Continuous Assessment Performance Analysis'), 'PrincipalDashboard.jsx does NOT render legacy Continuous Assessment Performance Analysis card');
    check(!prinSrc.includes('Official Class-wise Overall Pass'), 'PrincipalDashboard.jsx does NOT render legacy Official Class-wise Overall Pass table');
    check(prinSrc.includes('<ExecutiveResultDashboard />'), 'PrincipalDashboard.jsx renders shared ExecutiveResultDashboard for Principal & VP');
    check(dashSrc.includes("user?.role === 'principal' || user?.role === 'vice_principal'"), 'DashboardPage.jsx shares PrincipalDashboard between Principal & Vice Principal');
    check(dashSrc.includes('<AssessmentStatusCard role="admin"'), 'DashboardPage.jsx preserves AssessmentStatusCard for Admin');

    const execSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/Dashboard/ExecutiveResultDashboard.jsx'), 'utf8');
    for (const col of ['Department / Programme', 'Year', 'Registered', 'Result Received', 'Passed', 'Percentage', 'Percentage (Overall)']) {
      check(execSrc.includes(col), `ExecutiveResultDashboard.jsx Overall Result Table has column: ${col}`);
    }
    for (const sec of ['Pass Percentage Without First Year', 'Pass Percentage for First Year', 'UG Overall Pass', 'PG Overall Pass', 'College Overall Pass']) {
      check(execSrc.includes(sec), `ExecutiveResultDashboard.jsx Overall Result Table includes section: ${sec}`);
    }
    for (const code of ['ME_CSE', 'ME_EST', 'ME_SE', 'ME_MFE']) {
      check(pgList.some(p => p.programmeCode === code), `PG analysis represents programme ${code} (not silently omitted)`);
    }

    console.log(`\nSummary: ${passed}/${total} passed`);
  } finally {
    server.close();
  }
}

run().then(() => process.exit(0)).catch(err => {
  console.error(err);
  process.exit(1);
});
