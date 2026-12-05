/**
 * test_ia_result_analysis_hod_selection.cjs
 * Synthetic Regression Test Suite for IA1 & IA2 Result Analysis with HOD Subject Selection
 *
 * SAFETY & ISOLATION:
 * - 100% in-memory synthetic mock database. Zero production DB connections or writes.
 * - Mounts real Express resultAnalysisRoutes and tests via real HTTP requests.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_ia_result_analysis_test_secret_32chars!';

const dotenv = require('../server/node_modules/dotenv');
const origDotenvConfig = dotenv.config;
dotenv.config = () => ({ parsed: {} });

const mysql = require('../server/node_modules/mysql2/promise');
const origCreatePool = mysql.createPool;
mysql.createPool = () => {
  throw new Error('Database connection disabled for isolated testing');
};

const express = require('../server/node_modules/express');
const db = require('../server/db.js').default || require('../server/db.js');
const { generateAuthToken, computePasswordFingerprint } = require('../server/routes/auth.js');
const resultAnalysisModule = require('../server/routes/resultAnalysis.js');
const resultAnalysisRoutes = resultAnalysisModule.default || resultAnalysisModule;
const { evaluateAssessmentFromExamMarks } = resultAnalysisModule;

dotenv.config = origDotenvConfig;
mysql.createPool = origCreatePool;

const PWD = 'SyntheticTest#2026';
const PWF = computePasswordFingerprint(PWD);

// Synthetic fixtures
const STAFFS = [
  { id: 'PRIN_1', name: 'Principal', email: 'principal@nscet.org', role: 'principal', department: 'Principal Office', password: PWD, is_active: 1, status: 'active' },
  { id: 'HOD_CSE', name: 'CSE HOD', email: 'hodcse@nscet.org', role: 'hod', department: 'Computer Science and Engineering', password: PWD, is_active: 1, status: 'active' },
  { id: 'HOD_SH', name: 'S&H HOD', email: 'hodsh@nscet.org', role: 'hod', department: 'Science and Humanities', password: PWD, is_active: 1, status: 'active' },
  { id: 'FORMER_HOD', name: 'Former HOD', email: 'former@nscet.org', role: 'hod', department: 'Computer Science and Engineering', password: PWD, is_active: 1, status: 'active' },
  { id: 'INACTIVE_HOD', name: 'Inactive HOD', email: 'inactive@nscet.org', role: 'hod', department: 'Electronics and Communication Engineering', password: PWD, is_active: 0, status: 'inactive' },
  { id: 'FAC_1', name: 'Faculty One', email: 'fac1@nscet.org', role: 'faculty', department: 'Computer Science and Engineering', password: PWD, is_active: 1, status: 'active' },
  { id: 'FAC_2', name: 'Faculty Two', email: 'fac2@nscet.org', role: 'faculty', department: 'Computer Science and Engineering', password: PWD, is_active: 1, status: 'active' },
  { id: 'FAC_DUP_1', name: 'Dr. S. Kumar', email: 'dup1@nscet.org', role: 'faculty', department: 'Electronics and Communication Engineering', password: PWD, is_active: 1, status: 'active' },
  { id: 'FAC_DUP_2', name: 'Mrs. S. Kumar', email: 'dup2@nscet.org', role: 'faculty', department: 'Computer Science and Engineering', password: PWD, is_active: 1, status: 'active' },
  { id: 'FAC_UNIQ', name: 'Prof. Unique Coordinator', email: 'uniq@nscet.org', role: 'faculty', department: 'Electronics and Communication Engineering', password: PWD, is_active: 1, status: 'active' }
];

const APPOINTMENTS = [
  { id: 1, staff_id: 'HOD_CSE', department: 'Computer Science and Engineering', is_active: 1, status: 'active', end_date: null },
  { id: 2, staff_id: 'HOD_SH', department: 'Science and Humanities', is_active: 1, status: 'active', end_date: null },
  { id: 3, staff_id: 'FORMER_HOD', department: 'Computer Science and Engineering', is_active: 0, status: 'ended', end_date: '2025-01-01' },
  { id: 4, staff_id: 'INACTIVE_HOD', department: 'Electronics and Communication Engineering', is_active: 1, status: 'active', end_date: null }
];

const CLASSES = [
  { id: 'CL_SH_1', name: 'I - B.E. (CSE-A)', department: 'Science and Humanities', year_label: 'I', semester: 1, section: 'A', academic_year: '2026-2027', batch: '2026-2030', class_coordinator: 'Unique Coordinator', asst_coordinator: '' },
  { id: 'CL_CSE_3', name: 'CSE - III Year', department: 'Computer Science and Engineering', year_label: 'III', semester: 5, section: 'A', academic_year: '2026-2027', batch: '2024-2028', class_coordinator: 'FAC_1', asst_coordinator: '' },
  { id: 'CL_PG_CSE', name: 'ME CSE - I Year', department: 'Computer Science and Engineering', year_label: 'I', semester: 1, section: 'A', academic_year: '2025-2026', batch: '2026-2028', class_coordinator: '', asst_coordinator: '' },
  { id: 'CL_ECE_2', name: 'ECE - II Year', department: 'Electronics and Communication Engineering', year_label: 'II', semester: 3, section: 'A', academic_year: '2026-2027', batch: '2025-2029', class_coordinator: 'S. Kumar', asst_coordinator: '' },
  { id: 'CL_CSE_NO_AY', name: 'CSE - IV Year', department: 'Computer Science and Engineering', year_label: 'IV', semester: 7, section: 'A', academic_year: '', batch: '2023-2027', class_coordinator: '', asst_coordinator: '' }
];

const SUBJECTS = [
  { id: 'SUB_SH_1', code: 'MA2511', name: 'Engineering Mathematics I', acronym: 'EMI', type: 'Theory', department: 'Science and Humanities', semester: 1, class_id: 'CL_SH_1' },
  { id: 'SUB_CSE_T', code: 'CS3501', name: 'Compiler Design', acronym: 'CD', type: 'Theory', department: 'Computer Science and Engineering', semester: 5, class_id: 'CL_CSE_3' },
  { id: 'SUB_CSE_TCL', code: 'CS3502', name: 'Operating Systems Lab Integrated', acronym: 'OS', type: 'Theory-cum-Lab', department: 'Computer Science and Engineering', semester: 5, class_id: 'CL_CSE_3' },
  { id: 'SUB_CSE_LAB', code: 'CS3511', name: 'Compiler Laboratory', acronym: 'CDL', type: 'Practical', department: 'Computer Science and Engineering', semester: 5, class_id: 'CL_CSE_3' },
  { id: 'SUB_CSE_SD', code: 'SD3501', name: 'Skill Development Course', acronym: 'SD', type: 'Theory', department: 'Computer Science and Engineering', semester: 5, class_id: 'CL_CSE_3' },
  { id: 'SUB_CSE_NM', code: 'NM3501', name: 'Naan Mudhalvan Cloud', acronym: 'NM', type: 'Theory', department: 'Computer Science and Engineering', semester: 5, class_id: 'CL_CSE_3' },
  { id: 'SUB_PG_1', code: 'CP2511', name: 'Advanced Algorithms', acronym: 'AA', type: 'Theory', department: 'Computer Science and Engineering', semester: 1, class_id: 'CL_PG_CSE' },
  { id: 'SUB_ECE_1', code: 'EC2531', name: 'Signals and Systems', acronym: 'SS', type: 'Theory', department: 'Electronics and Communication Engineering', semester: 3, class_id: 'CL_ECE_2' }
];

const STUDENTS = [
  { id: 'ST_C1', class_id: 'CL_CSE_3' },
  { id: 'ST_C2', class_id: 'CL_CSE_3' },
  { id: 'ST_C3', class_id: 'CL_CSE_3' },
  { id: 'ST_C4', class_id: 'CL_CSE_3' },
  { id: 'ST_C5', class_id: 'CL_CSE_3' },
  { id: 'ST_P1', class_id: 'CL_PG_CSE' },
  { id: 'ST_S1', class_id: 'CL_SH_1' }
];

const MARKS_SESSIONS = [
  { id: 101, class_id: 'CL_CSE_3', subject_id: 'SUB_CSE_T', session_label: 'internal1' },
  { id: 102, class_id: 'CL_CSE_3', subject_id: 'SUB_CSE_TCL', session_label: 'internal1' },
  // Note: SUB_CSE_TCL has NO internal2 session -> Session Not Created for IA2!
  { id: 201, class_id: 'CL_CSE_3', subject_id: 'SUB_CSE_T', session_label: 'internal2' },
  { id: 301, class_id: 'CL_PG_CSE', subject_id: 'SUB_PG_1', session_label: 'internal1' }
];

// Attendance/marks:
// IA1 SUB_CSE_T (session 101): ST_C1=50 (PASS), ST_C2=49.99 (FAIL), ST_C3='AB' (ABSENT), ST_C4=null (NOT ENTERED), ST_C5 missing row (NOT ENTERED)
// IA1 SUB_CSE_TCL (session 102): ST_C1=80 (PASS), ST_C2=70 (PASS), ST_C3=0 (FAIL), ST_C4='A' (ABSENT), ST_C5=55 (PASS)
// Total IA1 for CL_CSE_3 (2 subjects * 5 students = 10 slots):
//   Passed: 1 (50) + 3 (80,70,55) = 4
//   Failed: 1 (49.99) + 1 (0) = 2
//   Appeared: 4 + 2 = 6 -> Pass% = 4/6*100 = 66.67%
//   Absent: 2 ('AB', 'A')
//   Not Entered: 2 (null, missing)
//   Session Not Created: 0
// IA2 SUB_CSE_T (session 201): ST_C1=90 (PASS), ST_C2=60 (PASS), ST_C3=50 (PASS), ST_C4=30 (FAIL), ST_C5=75 (PASS)
// IA2 SUB_CSE_TCL: no session -> 5 Session Not Created slots
//   IA2 Appeared: 5, Passed: 4, Failed: 1 -> Pass% = 80.00%, Session Not Created: 5
const SESSION_ATTENDANCE = [
  { session_id: 101, student_id: 'ST_C1', internal_exam_mark: '50.00', attendance_mark: '0.00', lab_mark: '0.00' },
  { session_id: 101, student_id: 'ST_C2', internal_exam_mark: '49.99', attendance_mark: '5.00', lab_mark: '95.00' },
  { session_id: 101, student_id: 'ST_C3', internal_exam_mark: 'AB', attendance_mark: '5.00', lab_mark: '95.00' },
  { session_id: 101, student_id: 'ST_C4', internal_exam_mark: null, attendance_mark: '5.00', lab_mark: '95.00' },
  { session_id: 102, student_id: 'ST_C1', internal_exam_mark: '80', attendance_mark: '0', lab_mark: '0' },
  { session_id: 102, student_id: 'ST_C2', internal_exam_mark: '70', attendance_mark: '0', lab_mark: '0' },
  { session_id: 102, student_id: 'ST_C3', internal_exam_mark: '0', attendance_mark: '5', lab_mark: '100' },
  { session_id: 102, student_id: 'ST_C4', internal_exam_mark: 'A', attendance_mark: '5', lab_mark: '100' },
  { session_id: 102, student_id: 'ST_C5', internal_exam_mark: '55', attendance_mark: '0', lab_mark: '0' },
  { session_id: 201, student_id: 'ST_C1', internal_exam_mark: '90', attendance_mark: '0', lab_mark: '0' },
  { session_id: 201, student_id: 'ST_C2', internal_exam_mark: '60', attendance_mark: '0', lab_mark: '0' },
  { session_id: 201, student_id: 'ST_C3', internal_exam_mark: '50', attendance_mark: '0', lab_mark: '0' },
  { session_id: 201, student_id: 'ST_C4', internal_exam_mark: '30', attendance_mark: '5', lab_mark: '99' },
  { session_id: 201, student_id: 'ST_C5', internal_exam_mark: '75', attendance_mark: '0', lab_mark: '0' },
  { session_id: 301, student_id: 'ST_P1', internal_exam_mark: '65', attendance_mark: '0', lab_mark: '0' }
];

// In-memory selection tables
let nextHeaderId = 1;
let nextSubRowId = 1;
const HEADERS = [];
const HEADER_SUBJECTS = [];

let mockMissingAyConfig = false;

function handleQuery(sql, params = []) {
  const q = sql.replace(/\s+/g, ' ').trim();

  if (q.startsWith('SELECT') && q.includes('FROM staffs WHERE id = ?')) {
    const id = params[0];
    return [STAFFS.filter(s => s.id === id)];
  }
  if (q.startsWith('SELECT id, name FROM staffs')) {
    return [STAFFS.map(s => ({ id: s.id, name: s.name }))];
  }
  if (q.includes('INFORMATION_SCHEMA.COLUMNS') && q.includes("TABLE_NAME = 'staffs'")) {
    return [[{ COLUMN_NAME: 'is_active' }, { COLUMN_NAME: 'status' }]];
  }
  if (q.includes('INFORMATION_SCHEMA.TABLES') && q.includes("TABLE_NAME = 'department_hod_appointments'")) {
    return [[{ TABLE_NAME: 'department_hod_appointments' }]];
  }
  if (q.includes('FROM department_hod_appointments')) {
    if (q.includes('staff_id = ?') || q.includes('dha.staff_id = ?')) {
      const staffId = params[0];
      return [APPOINTMENTS.filter(a => a.staff_id === staffId && a.is_active === 1)];
    }
    const deptSet = new Set(params);
    return [APPOINTMENTS.filter(a => deptSet.has(a.department) && a.is_active === 1)];
  }
  if (q.includes('FROM academic_years WHERE is_current = 1')) {
    if (mockMissingAyConfig) return [[]];
    return [[{ id: 1, code: '2026-2027', is_current: 1 }]];
  }
  if (q.includes('SELECT code FROM academic_years')) {
    if (mockMissingAyConfig) return [[]];
    return [[{ code: '2026-2027' }, { code: '2025-2026' }]];
  }
  if (q.includes('FROM assessment_cycles WHERE academic_year_id = ?')) {
    return [[
      { id: 1, academic_year_id: 1, name: 'IA 1', cycle_type: 'ODD_INTERNAL_1', status: 'ACTIVE', marks_entry_deadline: null },
      { id: 2, academic_year_id: 1, name: 'IA 2', cycle_type: 'ODD_INTERNAL_2', status: 'PLANNED', marks_entry_deadline: null }
    ]];
  }
  if (q.includes('FROM classes WHERE id = ?')) {
    return [CLASSES.filter(c => c.id === params[0])];
  }
  if (q.includes('FROM classes')) {
    return [CLASSES];
  }
  if (q.includes('FROM subjects WHERE class_id IN')) {
    const set = new Set(params);
    return [SUBJECTS.filter(s => set.has(s.class_id))];
  }
  if (q.includes('FROM subjects WHERE class_id = ?')) {
    return [SUBJECTS.filter(s => s.class_id === params[0])];
  }
  if (q.includes('FROM students')) {
    return [STUDENTS];
  }
  if (q.includes('FROM marks_sessions')) {
    return [MARKS_SESSIONS];
  }
  if (q.includes('FROM session_attendance')) {
    const set = new Set(params);
    return [SESSION_ATTENDANCE.filter(r => set.has(r.session_id))];
  }
  if (q.includes('FROM ia_result_analysis_selection_headers WHERE department = ?')) {
    return [HEADERS.filter(h => h.department === params[0])];
  }
  if (q.includes('FROM ia_result_analysis_selection_headers WHERE academic_year = ? AND semester = ? AND class_id = ?')) {
    return [HEADERS.filter(h => h.academic_year === params[0] && h.semester === params[1] && h.class_id === params[2])];
  }
  if (q.includes('FROM ia_result_analysis_selection_headers')) {
    return [HEADERS];
  }
  if (q.includes('FROM ia_result_analysis_selection_subjects WHERE header_id IN')) {
    const set = new Set(params);
    return [HEADER_SUBJECTS.filter(r => set.has(r.header_id) && r.is_selected === 1)];
  }
  if (q.startsWith('INSERT INTO ia_result_analysis_selection_headers')) {
    const [ay, dept, classId, reg, prog, yearLabel, sem, staffId] = params;
    const existing = HEADERS.find(h => h.academic_year === ay && h.semester === sem && h.class_id === classId);
    if (existing) {
      existing.department = dept;
      existing.regulation = reg;
      existing.programme = prog;
      existing.year_label = yearLabel;
      existing.selected_by_staff_id = staffId;
      existing.selected_at = new Date().toISOString();
    } else {
      HEADERS.push({
        id: nextHeaderId++,
        academic_year: ay,
        department: dept,
        class_id: classId,
        regulation: reg,
        programme: prog,
        year_label: yearLabel,
        semester: sem,
        selected_by_staff_id: staffId,
        selected_at: new Date().toISOString()
      });
    }
    return [{ affectedRows: 1 }];
  }
  if (q.startsWith('DELETE FROM ia_result_analysis_selection_subjects WHERE header_id = ?')) {
    const hid = params[0];
    for (let i = HEADER_SUBJECTS.length - 1; i >= 0; i--) {
      if (HEADER_SUBJECTS[i].header_id === hid) HEADER_SUBJECTS.splice(i, 1);
    }
    return [{ affectedRows: 1 }];
  }
  if (q.startsWith('INSERT INTO ia_result_analysis_selection_subjects')) {
    const [hid, sid] = params;
    HEADER_SUBJECTS.push({ id: nextSubRowId++, header_id: hid, subject_id: sid, is_selected: 1 });
    return [{ affectedRows: 1 }];
  }

  throw new Error(`Unhandled mock SQL: ${q}`);
}

db.execute = async (sql, params = []) => handleQuery(sql, params);
db.query = async (sql, params = []) => handleQuery(sql, params);
db.getConnection = async () => ({
  beginTransaction: async () => {},
  commit: async () => {},
  rollback: async () => {},
  release: () => {},
  execute: async (sql, params = []) => handleQuery(sql, params),
  query: async (sql, params = []) => handleQuery(sql, params)
});

function tokenFor(staff) {
  return generateAuthToken({
    id: staff.id,
    role: staff.role,
    department: staff.department,
    pwf: PWF
  });
}

function requestJson(port, method, reqPath, token, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let passed = 0;
let failed = 0;
function check(cond, name, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } else {
    failed++;
    console.error(`  ❌ [FAIL] ${name}${detail ? ': ' + detail : ''}`);
  }
}

async function run() {
  const app = express();
  app.use(express.json());
  app.use('/api/result-analysis', resultAnalysisRoutes);

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();

  const prinToken = tokenFor(STAFFS[0]);
  const cseHodToken = tokenFor(STAFFS[1]);
  const shHodToken = tokenFor(STAFFS[2]);
  const formerHodToken = tokenFor(STAFFS[3]);
  const inactiveHodToken = tokenFor(STAFFS[4]);
  const facToken = tokenFor(STAFFS[5]);
  const facUnassignedToken = tokenFor(STAFFS[6]);
  const dup1Token = tokenFor(STAFFS[7]);
  const dup2Token = tokenFor(STAFFS[8]);
  const uniqCiToken = tokenFor(STAFFS[9]);

  try {
    console.log('\n🧪 Running IA1 & IA2 Result Analysis + HOD Selection Regression Tests\n');

    // 1. Authorization checks
    const unauth = await requestJson(port, 'GET', '/api/result-analysis/hod-selection', null);
    check(unauth.status === 401, 'Unauthenticated GET /hod-selection -> 401');

    const facPut = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', facToken, { classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: [] });
    check(facPut.status === 403, 'Faculty PUT /hod-selection -> 403');

    const formerPut = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', formerHodToken, { classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: [] });
    check(formerPut.status === 403, 'Former HOD PUT /hod-selection -> 403');

    const inactivePut = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', inactiveHodToken, { classId: 'CL_ECE_2', academicYear: '2026-2027', semester: 3, selectedSubjectIds: [] });
    check(inactivePut.status === 403, 'Inactive HOD PUT /hod-selection -> 403');

    const prinPut = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', prinToken, { classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: [] });
    check(prinPut.status === 403, 'Principal PUT /hod-selection -> 403 (HOD-only write)');

    const hodOnPrincipal = await requestJson(port, 'GET', '/api/result-analysis/principal-summary', cseHodToken);
    check(hodOnPrincipal.status === 403, 'HOD GET /principal-summary -> 403');

    // 2. Scope & subject eligibility checks
    const cseGet = await requestJson(port, 'GET', '/api/result-analysis/hod-selection', cseHodToken);
    check(cseGet.status === 200, 'CSE HOD GET /hod-selection -> 200');
    const cseClassIds = (cseGet.body.classes || []).map(c => c.classId);
    check(cseClassIds.includes('CL_CSE_3') && cseClassIds.includes('CL_PG_CSE') && !cseClassIds.includes('CL_SH_1') && !cseClassIds.includes('CL_ECE_2'),
      'CSE HOD sees UG III & PG CSE only (excludes S&H Year I and ECE)');

    const cse3 = cseGet.body.classes.find(c => c.classId === 'CL_CSE_3');
    const pgCse = cseGet.body.classes.find(c => c.classId === 'CL_PG_CSE');
    check(pgCse?.academicYear === '2025-2026', 'Historical class academicYear (2025-2026) preserved when no override saved');
    check(cse3.selectionStatus === 'SELECTION_PENDING', 'Initial class status is SELECTION_PENDING');
    const eligibleIds = cse3.eligibleSubjects.map(s => s.id);
    check(eligibleIds.includes('SUB_CSE_T') && eligibleIds.includes('SUB_CSE_TCL'), 'Includes Theory & Theory-cum-Lab (even with Lab in name)');
    check(!eligibleIds.includes('SUB_CSE_LAB') && !eligibleIds.includes('SUB_CSE_SD') && !eligibleIds.includes('SUB_CSE_NM'),
      'Excludes Practical, Skill Development, and Naan Mudhalvan');

    const shCrossScope = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', shHodToken, {
      classId: 'CL_PG_CSE', academicYear: '2026-2027', semester: 1, selectedSubjectIds: ['SUB_PG_1']
    });
    check(shCrossScope.status === 403, 'S&H HOD cannot save PG class selection -> 403');

    const ineligibleSave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodToken, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: ['SUB_CSE_SD']
    });
    check(ineligibleSave.status === 400, 'Saving Skill Development subject -> 400 rejected');

    const badSemSave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodToken, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 3, selectedSubjectIds: ['SUB_CSE_T']
    });
    check(badSemSave.status === 400, 'Mismatched semester on PUT /hod-selection -> 400 rejected');

    const badAySave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodToken, {
      classId: 'CL_CSE_3', academicYear: '1999-2000', semester: 5, selectedSubjectIds: ['SUB_CSE_T']
    });
    check(badAySave.status === 400, 'Invalid academicYear on PUT /hod-selection -> 400 rejected');

    const histAySave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodToken, {
      classId: 'CL_PG_CSE', academicYear: '2025-2026', semester: 1, selectedSubjectIds: ['SUB_PG_1']
    });
    check(histAySave.status === 200, 'Legitimate historical academicYear (2025-2026) allowed -> 200');

    // Historical retrieval consistency across GET /hod-selection, /hod-summary, and /principal-summary
    const histGetUnfiltered = await requestJson(port, 'GET', '/api/result-analysis/hod-selection', cseHodToken);
    const histPgUnfiltered = histGetUnfiltered.body.classes.find(c => c.classId === 'CL_PG_CSE');
    check(histPgUnfiltered?.academicYear === '2025-2026' && histPgUnfiltered?.selectionStatus === 'CONFIGURED',
      'Unfiltered GET /hod-selection retrieves saved historical (2025-2026) selection');

    const histGetFiltered = await requestJson(port, 'GET', '/api/result-analysis/hod-selection?academicYear=2025-2026', cseHodToken);
    const histPgFiltered = histGetFiltered.body.classes.find(c => c.classId === 'CL_PG_CSE');
    check(histPgFiltered?.selectionStatus === 'CONFIGURED' && histPgFiltered?.selectedSubjectCount === 1,
      'Filtered GET /hod-selection?academicYear=2025-2026 retrieves historical selection');

    const histPrin = await requestJson(port, 'GET', '/api/result-analysis/principal-summary?academicYear=2025-2026', prinToken);
    const histHod = await requestJson(port, 'GET', '/api/result-analysis/hod-summary?academicYear=2025-2026', cseHodToken);
    const histPrinPg = histPrin.body.classWise.find(c => c.classId === 'CL_PG_CSE');
    const histHodPg = histHod.body.classWise.find(c => c.classId === 'CL_PG_CSE');
    check(
      histPrinPg?.selectionStatus === 'CONFIGURED' &&
      histPrinPg?.ia1?.passed === 1 &&
      histHodPg?.ia1?.passed === 1,
      'Historical ?academicYear=2025-2026 aggregation consistent across Principal & HOD'
    );

    // Missing academic-year configuration must fail closed (503), never fail open
    mockMissingAyConfig = true;
    const missingAySave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodToken, {
      classId: 'CL_CSE_NO_AY', academicYear: '2099-2100', semester: 7, selectedSubjectIds: []
    });
    mockMissingAyConfig = false;
    check(missingAySave.status === 503 && missingAySave.body.code === 'ACADEMIC_YEAR_CONFIG_UNAVAILABLE',
      'Missing academic-year configuration fails closed (503) instead of failing open');

    // 3. Empty selection vs Selection Pending distinction
    const saveEmptySh = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', shHodToken, {
      classId: 'CL_SH_1', academicYear: '2026-2027', semester: 1, selectedSubjectIds: []
    });
    check(saveEmptySh.status === 200 && saveEmptySh.body.selectionStatus === 'CONFIGURED' && saveEmptySh.body.selectedSubjectCount === 0,
      'Saving empty selection [] transitions to CONFIGURED (0 subjects)');

    // 4. Save CSE selection for IA1 & IA2
    const saveCse = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodToken, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: ['SUB_CSE_T', 'SUB_CSE_TCL']
    });
    check(saveCse.status === 200 && saveCse.body.selectedSubjectCount === 2, 'CSE HOD saves Theory + Theory-cum-Lab selection');

    // 5. Principal summary verification
    const prinRes = await requestJson(port, 'GET', '/api/result-analysis/principal-summary', prinToken);
    check(prinRes.status === 200, 'Principal GET /principal-summary -> 200');

    const clCse3Summary = (prinRes.body.classWise || []).find(c => c.classId === 'CL_CSE_3');
    const clSh1Summary = (prinRes.body.classWise || []).find(c => c.classId === 'CL_SH_1');
    const clEce2Summary = (prinRes.body.classWise || []).find(c => c.classId === 'CL_ECE_2');

    check(clSh1Summary?.selectionStatus === 'CONFIGURED_EMPTY', 'Principal sees S&H empty save as CONFIGURED_EMPTY');
    check(clEce2Summary?.selectionStatus === 'SELECTION_PENDING', 'Principal sees unconfigured ECE as SELECTION_PENDING');

    // Verify exact IA1 numbers for CL_CSE_3
    check(clCse3Summary.ia1.appeared === 6 && clCse3Summary.ia1.passed === 4 && clCse3Summary.ia1.failed === 2,
      `IA1 Appeared=6, Passed=4, Failed=2 (got ${clCse3Summary.ia1.appeared}/${clCse3Summary.ia1.passed}/${clCse3Summary.ia1.failed})`);
    check(clCse3Summary.ia1.absent === 2 && clCse3Summary.ia1.notEntered === 2 && clCse3Summary.ia1.sessionNotCreated === 0,
      `IA1 Absent=2, NotEntered=2, SessionNotCreated=0 (got ${clCse3Summary.ia1.absent}/${clCse3Summary.ia1.notEntered}/${clCse3Summary.ia1.sessionNotCreated})`);
    check(clCse3Summary.ia1.passPercentage === 66.67, `IA1 Pass % = Passed/Appeared*100 = 66.67 (got ${clCse3Summary.ia1.passPercentage})`);

    // Verify exact IA2 numbers (same 2 subjects; SUB_CSE_TCL has no IA2 session -> 5 Session Not Created)
    check(clCse3Summary.ia2.appeared === 5 && clCse3Summary.ia2.passed === 4 && clCse3Summary.ia2.failed === 1 && clCse3Summary.ia2.sessionNotCreated === 5,
      'IA2 uses same selected subjects and separates Session Not Created (5)');
    check(clCse3Summary.ia2.passPercentage === 80, `IA2 Pass % = 80 (got ${clCse3Summary.ia2.passPercentage})`);
    check(clCse3Summary.comparison.passPctDelta === 13.33, `IA2 - IA1 delta = +13.33 (got ${clCse3Summary.comparison.passPctDelta})`);

    // Verify Year-wise separates I, II, III, PG & no subject/student breakdown
    const yearKeys = (prinRes.body.yearWise || []).map(y => y.yearKey);
    check(yearKeys.includes('I') && yearKeys.includes('II') && yearKeys.includes('III') && yearKeys.includes('PG'),
      'Year-wise summary separates I, II, III, PG');
    check(!('publishedSubjects' in prinRes.body) && !('students' in clCse3Summary) && !('subjects' in clCse3Summary),
      'Aggregate-only response (no subject-wise or student-wise arrays)');

    // 6. HOD aggregate summary checks
    const cseHodSum = await requestJson(port, 'GET', '/api/result-analysis/hod-summary', cseHodToken);
    check(cseHodSum.status === 200 && cseHodSum.body.scope === 'DEPARTMENT', 'CSE HOD GET /hod-summary -> 200');
    const hodClassIds = (cseHodSum.body.classWise || []).map(c => c.classId);
    check(hodClassIds.includes('CL_CSE_3') && hodClassIds.includes('CL_PG_CSE') && !hodClassIds.includes('CL_SH_1') && !hodClassIds.includes('CL_ECE_2'),
      'CSE HOD /hod-summary strictly scoped to CSE UG & PG (excludes S&H & ECE)');
    const hodClCse3 = (cseHodSum.body.classWise || []).find(c => c.classId === 'CL_CSE_3');
    check(
      hodClCse3?.ia1?.passPercentage === clCse3Summary?.ia1?.passPercentage &&
      hodClCse3?.ia2?.passPercentage === clCse3Summary?.ia2?.passPercentage &&
      hodClCse3?.ia1?.appeared === clCse3Summary?.ia1?.appeared,
      'Principal and HOD see identical aggregates for CL_CSE_3'
    );
    check(!('collegeOverall' in cseHodSum.body) && !('students' in hodClCse3) && !('subjects' in hodClCse3),
      'HOD /hod-summary excludes collegeOverall and subject/student arrays');

    const hodOtherDept = await requestJson(port, 'GET', '/api/result-analysis/hod-summary?department=ECE', cseHodToken);
    check(hodOtherDept.status === 403, 'CSE HOD cannot query another department on /hod-summary -> 403');

    const shHodSum = await requestJson(port, 'GET', '/api/result-analysis/hod-summary', shHodToken);
    const shYearKeys = (shHodSum.body.yearWise || []).map(y => y.yearKey);
    check(shHodSum.status === 200 && shYearKeys.length === 1 && shYearKeys[0] === 'I',
      'S&H HOD /hod-summary restricted strictly to First-Year UG (I)');

    // 7. Class Incharge scoped summary checks
    const ciSum = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary', facToken);
    check(ciSum.status === 200 && ciSum.body.scope === 'CLASS_INCHARGE', 'Assigned Class Incharge GET /class-incharge-summary -> 200');
    check((ciSum.body.classWise || []).length === 1 && ciSum.body.classWise[0].classId === 'CL_CSE_3',
      'Class Incharge sees ONLY assigned class CL_CSE_3');
    check(ciSum.body.classWise[0].ia1.passPercentage === 66.67 && ciSum.body.classWise[0].ia2.passPercentage === 80,
      'Class Incharge sees HOD-selected IA1/IA2 aggregates');
    check(!('students' in ciSum.body.classWise[0]) && !('subjects' in ciSum.body.classWise[0]),
      'Class Incharge response excludes subject-wise and student-wise arrays');

    const ciOtherClass = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary?classId=CL_ECE_2', facToken);
    check(ciOtherClass.status === 403, 'Class Incharge cannot access unassigned classId -> 403');

    const unassignedCi = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary', facUnassignedToken);
    check(unassignedCi.status === 403, 'Unassigned faculty denied on /class-incharge-summary -> 403');

    const dup1Res = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary', dup1Token);
    const dup2Res = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary', dup2Token);
    check(dup1Res.status === 403 && dup2Res.status === 403,
      'Duplicate normalized coordinator names (Dr. S. Kumar / Mrs. S. Kumar) fail closed -> 403');

    const uniqCiRes = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary', uniqCiToken);
    check(uniqCiRes.status === 200 && uniqCiRes.body.classWise[0]?.classId === 'CL_SH_1',
      'Unique normalized coordinator name resolves cleanly -> 200');
    check(
      prinRes.body.countBasis === 'STUDENT_SUBJECT_RECORDS' &&
      cseHodSum.body.countBasis === 'STUDENT_SUBJECT_RECORDS' &&
      ciSum.body.countBasis === 'STUDENT_SUBJECT_RECORDS',
      'All summary endpoints explicitly report countBasis = STUDENT_SUBJECT_RECORDS'
    );

    // 8. PrincipalDashboard static check: no legacy continuous-assessment fetch or conflicting bar chart, PG card intact
    const pdSource = fs.readFileSync(path.join(__dirname, '../src/components/Dashboard/PrincipalDashboard.jsx'), 'utf8');
    check(!pdSource.includes('getContinuousAssessment') && !pdSource.includes('Department Performance (Avg Score)'),
      'PrincipalDashboard removes legacy getContinuousAssessment fetch and conflicting avg-score chart');
    check(pdSource.includes('PG Student Strength') && pdSource.includes('pgStudentsCount'),
      'PrincipalDashboard preserves PG Student Strength card');

    // 9. Direct unit tests for evaluateAssessmentFromExamMarks (AB/A absent handling without sentinel DB writes)
    const unitSessionMap = new Map([['SUB_1', { id: 901 }]]);
    const unitAttMap = new Map([
      ['901::U1', '50.00'],
      ['901::U2', '49.99'],
      ['901::U3', '0'],
      ['901::U4', 'AB'],
      ['901::U5', 'a'],
      ['901::U6', null],
      ['901::U7', '']
      // U8 missing row; SUB_2 missing session
    ]);
    const unitMetrics = evaluateAssessmentFromExamMarks({
      studentIds: ['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7', 'U8'],
      selectedSubjectIds: ['SUB_1', 'SUB_2'],
      sessionBySubjectMap: unitSessionMap,
      attendanceBySessionStudentMap: unitAttMap
    });
    check(
      unitMetrics.passed === 1 && unitMetrics.failed === 2 && unitMetrics.appeared === 3 &&
      unitMetrics.absent === 2 && unitMetrics.notEntered === 3 && unitMetrics.sessionNotCreated === 8 &&
      unitMetrics.passPercentage === 33.33,
      'Unit test: evaluateAssessmentFromExamMarks handles AB/a, 0, 49.99, 50, NULL, empty, missing row, and missing session'
    );

    console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  } finally {
    server.close();
  }

  process.exit(failed > 0 ? 1 : 0);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
