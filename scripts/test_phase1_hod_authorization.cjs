/**
 * test_phase1_hod_authorization.cjs
 * Synthetic Regression Test Suite for MarkHub Phase 1: Complete HOD Authorization
 *
 * SAFETY & ISOLATION:
 * - 100% in-memory synthetic mock database. Zero production DB connections or writes.
 * - Tests every endpoint: /api/stats, /api/stats/hod-marks, /api/stats/assessment-status,
 *   /api/stats/student-strength, /api/stats/published-analysis, /api/classes,
 *   /api/students, /api/students/nominal-roll.
 */

const http = require('http');

process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_phase1_hod_auth_test_secret_32chars_min!';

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
const statsRoutes = require('../server/routes/stats.js').default || require('../server/routes/stats.js');
const studentsRoutes = require('../server/routes/students.js').default || require('../server/routes/students.js');
const classesRoutes = require('../server/routes/classes.js').default || require('../server/routes/classes.js');

dotenv.config = origDotenvConfig;
mysql.createPool = origCreatePool;

// ─────────────────────────────────────────────────────────────
// Synthetic Fixtures (Zero Production Data)
// ─────────────────────────────────────────────────────────────
const STAFF_PWD = 'SyntheticPass#2026';
const PWF = computePasswordFingerprint(STAFF_PWD);

const mockStaffs = [
  { id: 'ADM001', name: 'Admin User', role: 'admin', department: 'College Administration', email: 'admin@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  { id: 'PRN001', name: 'Principal User', role: 'principal', department: 'College Administration', email: 'principal@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  { id: 'VPN001', name: 'VP User', role: 'vice_principal', department: 'College Administration', email: 'vp_academic@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Active appointed CSE HOD
  { id: 'HOD_CSE_ACTIVE', name: 'Dr. CSE Active', role: 'hod', department: 'Computer Science and Engineering', email: 'hod_cse@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Former CSE HOD (still has role='hod' in staffs, but appointment is inactive)
  { id: 'HOD_CSE_FORMER', name: 'Dr. CSE Former', role: 'hod', department: 'Computer Science and Engineering', email: 'former_cse@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Expired ECE HOD (appointment effective_to is in the past)
  { id: 'HOD_ECE_EXPIRED', name: 'Dr. ECE Expired', role: 'hod', department: 'Electronics and Communication Engineering', email: 'exp_ece@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Vacant IT department staff with legacy role='hod' (no appointment in table)
  { id: 'HOD_IT_VACANT', name: 'Dr. IT Vacant', role: 'hod', department: 'Information Technology', email: 'vacant_it@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Inactive MECH HOD (appointment active, but staff account is_active=0)
  { id: 'HOD_MECH_INACTIVE', name: 'Dr. MECH Inactive', role: 'hod', department: 'Mechanical Engineering', email: 'inact_mech@nscet.org', password: STAFF_PWD, is_active: 0, status: 'inactive' },
  // Active S&H HOD
  { id: 'HOD_SH_ACTIVE', name: 'Dr. SH Active', role: 'hod', department: 'Science and Humanities', email: 'hod_sh@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Regular faculty (CSE)
  { id: 'FAC_CSE_1', name: 'Prof. CSE Faculty', role: 'faculty', department: 'Computer Science and Engineering', email: 'fac_cse@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' },
  // Class Incharge (IT II Year)
  { id: 'FAC_IT_IC', name: 'Prof. IT Incharge', role: 'faculty', department: 'Information Technology', class_role: 'Class Coordinator', email: 'ic_it@nscet.org', password: STAFF_PWD, is_active: 1, status: 'active' }
];

const pastDate = '2024-01-01 00:00:00';
const expiredDate = '2025-01-01 00:00:00';

const mockAppointments = [
  { id: 1, staff_id: 'HOD_CSE_ACTIVE', department_code: 'CSE', department_name: 'Computer Science and Engineering', is_active: 1, effective_from: pastDate, effective_to: null },
  { id: 2, staff_id: 'HOD_CSE_FORMER', department_code: 'CSE', department_name: 'Computer Science and Engineering', is_active: 0, effective_from: pastDate, effective_to: expiredDate },
  { id: 3, staff_id: 'HOD_ECE_EXPIRED', department_code: 'ECE', department_name: 'Electronics and Communication Engineering', is_active: 1, effective_from: pastDate, effective_to: expiredDate },
  { id: 4, staff_id: 'HOD_MECH_INACTIVE', department_code: 'MECH', department_name: 'Mechanical Engineering', is_active: 1, effective_from: pastDate, effective_to: null },
  { id: 5, staff_id: 'HOD_SH_ACTIVE', department_code: 'S&H', department_name: 'Science and Humanities', is_active: 1, effective_from: pastDate, effective_to: null }
];

const mockClasses = [
  { id: 'CL_CSE_II', name: 'CSE - II Year - III Sem', department: 'Computer Science and Engineering', year_label: 'II', semester: 3, section: 'A', academic_year: '2025-26', batch: '2024-28', class_coordinator: '', asst_coordinator: '' },
  { id: 'CL_ME_CSE_I', name: 'ME- I CSE', department: 'Computer Science and Engineering', year_label: 'I', semester: 1, section: 'A', academic_year: '2025-26', batch: '2025-27', class_coordinator: '', asst_coordinator: '' },
  { id: 'CL_IT_II', name: 'IT - II Year - III Sem', department: 'Information Technology', year_label: 'II', semester: 3, section: 'A', academic_year: '2025-26', batch: '2024-28', class_coordinator: 'FAC_IT_IC', asst_coordinator: '' },
  { id: 'CL_SH_CSE_A', name: 'I Year CSE A', department: 'Science and Humanities', year_label: 'I', semester: 1, section: 'A', academic_year: '2025-26', batch: '2025-29', class_coordinator: '', asst_coordinator: '' }
];

const mockStudents = [
  { id: 'ST_CSE_1', s_no: 1, roll_no: '921024104001', name: 'Student CSE 1', gender: 'Female', class_id: 'CL_CSE_II' },
  { id: 'ST_CSE_2', s_no: 2, roll_no: '921024104002', name: 'Student CSE 2', gender: 'Male', class_id: 'CL_CSE_II' },
  { id: 'ST_MEC_1', s_no: 1, roll_no: '921025405001', name: 'Student ME CSE 1', gender: 'Female', class_id: 'CL_ME_CSE_I' },
  { id: 'ST_IT_1', s_no: 1, roll_no: '921024205001', name: 'Student IT 1', gender: 'Male', class_id: 'CL_IT_II' },
  { id: 'ST_SH_1', s_no: 1, roll_no: '921025104001', name: 'Student SH 1', gender: 'Female', class_id: 'CL_SH_CSE_A' }
];

const mockSubjects = [
  { id: 'SUB_CSE_1', code: 'CS3301', name: 'Data Structures', type: 'Theory', department: 'Computer Science and Engineering', class_id: 'CL_CSE_II', faculty_id: 'FAC_CSE_1' },
  { id: 'SUB_IT_1', code: 'IT3301', name: 'Algorithms', type: 'Theory', department: 'Information Technology', class_id: 'CL_IT_II', faculty_id: 'FAC_IT_IC' },
  { id: 'SUB_SH_1', code: 'MA3151', name: 'Matrices', type: 'Theory', department: 'Science and Humanities', class_id: 'CL_SH_CSE_A', faculty_id: 'HOD_SH_ACTIVE' },
  { id: 'SUB_MEC_1', code: 'CP4151', name: 'PG Algo', type: 'Theory', department: 'Computer Science and Engineering', class_id: 'CL_ME_CSE_I', faculty_id: 'HOD_CSE_ACTIVE' }
];

let appointmentRegistryMode = 'NORMAL'; // 'NORMAL' | 'MISSING_TABLE' | 'DB_ERROR'

const mockDbHandler = async (sql, params = []) => {
  const norm = sql.trim().replace(/\s+/g, ' ');

  // Admin password fingerprint lookup
  if (/SELECT password FROM staffs WHERE id = \? OR LOWER\(email\) = \?/i.test(norm)) {
    const staff = mockStaffs.find(s => s.id === params[0] || s.email.toLowerCase() === String(params[1] || '').toLowerCase());
    return staff ? [[{ password: staff.password }]] : [[]];
  }

  // resolveActingStaff
  if (/SELECT id, name, role, department, password FROM staffs WHERE id = \?/i.test(norm)) {
    const uid = params[0];
    const staff = mockStaffs.find(s => s.id === uid);
    return staff ? [[{ ...staff }]] : [[]];
  }

  // Full staff lookup
  if (/SELECT \* FROM staffs WHERE id = \?/i.test(norm)) {
    const staff = mockStaffs.find(s => s.id === params[0]);
    return staff ? [[{ ...staff }]] : [[]];
  }

  if (/SELECT id, name, short_name, class_role, department FROM staffs WHERE id = \?/i.test(norm)) {
    const staff = mockStaffs.find(s => s.id === params[0]);
    return staff ? [[{ ...staff }]] : [[]];
  }

  if (/SELECT class_role FROM staffs WHERE id = \?/i.test(norm)) {
    const staff = mockStaffs.find(s => s.id === params[0]);
    return staff ? [[{ class_role: staff.class_role || null }]] : [[]];
  }

  // Appointment registry queries
  if (/FROM department_hod_appointments/i.test(norm)) {
    if (appointmentRegistryMode === 'MISSING_TABLE') {
      const err = new Error("Table 'markhub_db.department_hod_appointments' doesn't exist");
      err.code = 'ER_NO_SUCH_TABLE';
      err.errno = 1146;
      err.sqlState = '42S02';
      throw err;
    }
    if (appointmentRegistryMode === 'DB_ERROR') {
      const err = new Error('Simulated database connection failure');
      err.code = 'ECONNREFUSED';
      throw err;
    }

    const deptCode = params[0];
    const matches = mockAppointments
      .filter(a => a.is_active === 1 && (a.department_code === deptCode || params.includes(a.department_name)))
      .map(a => {
        const st = mockStaffs.find(s => s.id === a.staff_id);
        return {
          appointment_id: a.id,
          staff_id: a.staff_id,
          appt_is_active: a.is_active,
          effective_from: a.effective_from,
          effective_to: a.effective_to,
          department_code: a.department_code,
          department_name: a.department_name,
          id: st?.id,
          name: st?.name,
          email: st?.email,
          department: st?.department,
          role: st?.role
        };
      });
    return [matches];
  }

  // Classes queries
  if (/FROM classes c LEFT JOIN students s ON s\.class_id = c\.id/i.test(norm)) {
    return [mockClasses.map(c => ({
      ...c,
      student_count: mockStudents.filter(st => st.class_id === c.id).length
    }))];
  }

  if (/FROM classes WHERE id = \?/i.test(norm)) {
    const c = mockClasses.find(cls => cls.id === params[0]);
    return [c ? [{ ...c }] : []];
  }

  if (/FROM classes/i.test(norm)) {
    if (/year_label = \?/i.test(norm)) {
      return [mockClasses.filter(c => c.year_label === params[0]).map(c => ({ ...c }))];
    }
    return [mockClasses.map(c => ({ ...c }))];
  }

  // Students queries
  if (/SHOW COLUMNS FROM students LIKE 'gender'/i.test(norm)) {
    return [[{ Field: 'gender' }]];
  }

  if (/FROM students WHERE class_id IN/i.test(norm)) {
    const classIds = params;
    return [mockStudents.filter(st => classIds.includes(st.class_id)).map(st => ({ ...st }))];
  }

  if (/FROM students WHERE class_id = \?/i.test(norm)) {
    return [mockStudents.filter(st => st.class_id === params[0]).map(st => ({ ...st }))];
  }

  if (/SELECT COUNT\(\*\) AS (count|totalStudents|deptStudents) FROM students/i.test(norm)) {
    return [[{ count: mockStudents.length, totalStudents: mockStudents.length, deptStudents: 2 }]];
  }

  if (/SELECT COUNT\(st\.id\) AS deptStudents FROM students st/i.test(norm)) {
    return [[{ deptStudents: 2 }]];
  }

  // Subjects queries
  if (/SELECT DISTINCT class_id FROM subjects WHERE faculty_id = \?/i.test(norm)) {
    return [mockSubjects.filter(s => s.faculty_id === params[0]).map(s => ({ class_id: s.class_id }))];
  }

  if (/SELECT id FROM subjects WHERE class_id = \? AND faculty_id = \?/i.test(norm)) {
    return [mockSubjects.filter(s => s.class_id === params[0] && s.faculty_id === params[1]).map(s => ({ id: s.id }))];
  }

  if (/SELECT id, code, name, department, class_id, faculty_id FROM subjects WHERE id = \?/i.test(norm)) {
    return [mockSubjects.filter(s => s.id === params[0]).map(s => ({ ...s }))];
  }

  if (/FROM subjects s JOIN classes c/i.test(norm) || /FROM subjects/i.test(norm)) {
    return [[{ totalSubjects: mockSubjects.length, subCount: 1, deptSubCount: 1 }]];
  }

  // Stats & assessment status & hod_declaration_subjects
  if (/FROM hod_declaration_subjects/i.test(norm)) {
    return [[]];
  }

  if (/FROM marks_sessions/i.test(norm)) {
    return [[{ totalSessions: 0, pendingCount: 0, globalAvg: 0, thisMonth: 0 }]];
  }

  if (/FROM staffs WHERE id = \? OR email/i.test(norm)) {
    return [mockStaffs.filter(s => s.id === params[0]).map(s => ({ id: s.id }))];
  }

  return [[]];
};

db.execute = mockDbHandler;
db.query = mockDbHandler;

// ─────────────────────────────────────────────────────────────
// Test Harness
// ─────────────────────────────────────────────────────────────
let passCount = 0;
let failCount = 0;
function assert(cond, msg) {
  if (cond) {
    passCount++;
    console.log(`  ✓ [PASS] ${msg}`);
  } else {
    failCount++;
    console.error(`  ✗ [FAIL] ${msg}`);
  }
}

function makeToken(id, role) {
  return generateAuthToken({ id, role, email: `${id.toLowerCase()}@nscet.org`, pwf: PWF });
}

async function request(server, method, path, token = null) {
  const addr = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: addr.port,
      path,
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    }, res => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode, data: body });
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function runTests() {
  const app = express();
  app.use(express.json());
  app.use('/api/stats', statsRoutes);
  app.use('/api/students', studentsRoutes);
  app.use('/api/classes', classesRoutes);

  const server = await new Promise(res => {
    const s = app.listen(0, '127.0.0.1', () => res(s));
  });

  try {
    console.log('================================================================');
    console.log('MARKHUB PHASE 1: HOD AUTHORIZATION REGRESSION SUITE');
    console.log('================================================================\n');

    const tAdmin = makeToken('ADMIN', 'admin');
    const tPrin = makeToken('PRIN', 'principal');
    const tVp = makeToken('VP', 'vice_principal');
    const tCseActive = makeToken('HOD_CSE_ACTIVE', 'hod');
    const tCseFormer = makeToken('HOD_CSE_FORMER', 'hod');
    const tEceExpired = makeToken('HOD_ECE_EXPIRED', 'hod');
    const tItVacant = makeToken('HOD_IT_VACANT', 'hod');
    const tMechInactive = makeToken('HOD_MECH_INACTIVE', 'hod');
    const tShActive = makeToken('HOD_SH_ACTIVE', 'hod');
    const tFaculty = makeToken('FAC_CSE_1', 'faculty');
    const tIncharge = makeToken('FAC_IT_IC', 'faculty');

    // 1. Active appointed Core HOD (CSE: UG II-IV + ME_CSE, no UG Year I or IT)
    console.log('[1] Active Appointed Core HOD (CSE)');
    const cseStr = await request(server, 'GET', '/api/stats/student-strength', tCseActive);
    assert(cseStr.status === 200, 'Active CSE HOD gets HTTP 200 on /stats/student-strength');
    assert(cseStr.data?.ugStudents === 2 && cseStr.data?.pgStudents === 1 && cseStr.data?.firstYearStudents === 0, 'CSE HOD counts UG(2)+PG(1)+FirstYear(0)');

    const cseClasses = await request(server, 'GET', '/api/classes', tCseActive);
    assert(cseClasses.status === 200, 'Active CSE HOD gets HTTP 200 on /api/classes');
    const cseClassIds = (cseClasses.data || []).map(c => c.id);
    assert(cseClassIds.includes('CL_CSE_II') && cseClassIds.includes('CL_ME_CSE_I'), 'CSE HOD sees CSE II Yr and M.E. CSE');
    assert(!cseClassIds.includes('CL_IT_II') && !cseClassIds.includes('CL_SH_CSE_A'), 'CSE HOD cannot see IT or First-Year S&H classes');

    const cseNominal = await request(server, 'GET', '/api/students/nominal-roll', tCseActive);
    assert(cseNominal.status === 200 && cseNominal.data?.scope === 'DEPARTMENT_SCOPED', 'CSE HOD nominal roll is DEPARTMENT_SCOPED');
    assert(cseNominal.data?.strengthSummary?.total === 3, 'CSE HOD nominal roll total matches 3 (2 UG + 1 PG)');

    // 2. Wrong department via query params -> 403
    console.log('\n[2] Wrong Department / Class Query Parameter Rejection');
    const wrongDeptStr = await request(server, 'GET', '/api/stats/student-strength?department=Information%20Technology', tCseActive);
    assert(wrongDeptStr.status === 403, 'CSE HOD querying IT on /stats/student-strength rejected with 403');

    const wrongDeptStats = await request(server, 'GET', '/api/stats?department=Information%20Technology', tCseActive);
    assert(wrongDeptStats.status === 403, 'CSE HOD querying IT on /api/stats rejected with 403');

    const wrongDeptHodMarks = await request(server, 'GET', '/api/stats/hod-marks?department=Information%20Technology', tCseActive);
    assert(wrongDeptHodMarks.status === 403, 'CSE HOD querying IT on /api/stats/hod-marks rejected with 403');

    const wrongDeptAssess = await request(server, 'GET', '/api/stats/assessment-status?department=Information%20Technology', tCseActive);
    assert(wrongDeptAssess.status === 403, 'CSE HOD querying IT on /api/stats/assessment-status rejected with 403');

    const wrongClassAssess = await request(server, 'GET', '/api/stats/assessment-status?classId=CL_IT_II', tCseActive);
    assert(wrongClassAssess.status === 403, 'CSE HOD querying IT classId on /api/stats/assessment-status rejected with 403');

    const wrongDeptNom = await request(server, 'GET', '/api/students/nominal-roll?department=Information%20Technology', tCseActive);
    assert(wrongDeptNom.status === 403, 'CSE HOD querying IT on /api/students/nominal-roll rejected with 403');

    const crossStud = await request(server, 'GET', '/api/students?classId=CL_IT_II', tCseActive);
    assert(crossStud.status === 403, 'CSE HOD querying IT students on /api/students rejected with 403');

    // 3. Former, Expired, Vacant, and Inactive HOD accounts
    console.log('\n[3] Former, Expired, Vacant & Inactive HOD Rejection');
    for (const [label, tok] of [
      ['Former HOD', tCseFormer],
      ['Expired HOD', tEceExpired],
      ['Vacant Dept HOD', tItVacant],
      ['Inactive Staff HOD', tMechInactive]
    ]) {
      const rStr = await request(server, 'GET', '/api/stats/student-strength', tok);
      const rNom = await request(server, 'GET', '/api/students/nominal-roll', tok);
      const rHodMarks = await request(server, 'GET', '/api/stats/hod-marks?department=Computer%20Science%20and%20Engineering', tok);
      assert(rStr.status === 403, `${label} denied on /stats/student-strength (403)`);
      assert(rNom.status === 403, `${label} denied on /students/nominal-roll (403)`);
      assert(rHodMarks.status === 403, `${label} denied on /stats/hod-marks (403)`);
    }

    // 4. Science & Humanities HOD scope (First-Year UG only, excludes PG Year I)
    console.log('\n[4] Science & Humanities HOD Scope');
    const shStr = await request(server, 'GET', '/api/stats/student-strength', tShActive);
    assert(shStr.status === 200 && shStr.data?.firstYearStudents === 1 && shStr.data?.pgStudents === 0 && shStr.data?.ugStudents === 0, 'S&H HOD sees First Year UG (1) and excludes PG Year I');

    const shClasses = await request(server, 'GET', '/api/classes', tShActive);
    const shClassIds = (shClasses.data || []).map(c => c.id);
    assert(shClassIds.includes('CL_SH_CSE_A') && !shClassIds.includes('CL_ME_CSE_I') && !shClassIds.includes('CL_CSE_II'), 'S&H HOD /api/classes excludes PG Year I and Core UG');

    // 5. Admin, Principal, VP College-Wide Access & Published Analysis restriction
    console.log('\n[5] Admin, Principal & VP College-Wide Access');
    for (const [label, tok] of [['Admin', tAdmin], ['Principal', tPrin], ['Vice Principal', tVp]]) {
      const pStr = await request(server, 'GET', '/api/stats/student-strength', tok);
      const pPub = await request(server, 'GET', '/api/stats/published-analysis', tok);
      const pCls = await request(server, 'GET', '/api/classes', tok);
      assert(pStr.status === 200 && pStr.data?.overallStudents === 5, `${label} sees college-wide strength (5)`);
      assert(pPub.status === 200, `${label} accesses /stats/published-analysis (200)`);
      assert(pCls.status === 200 && (pCls.data || []).length === 4, `${label} sees all 4 classes on /api/classes`);
    }
    const hodPub = await request(server, 'GET', '/api/stats/published-analysis', tCseActive);
    assert(hodPub.status === 403, 'HOD denied on /stats/published-analysis (403)');

    // 6. Regular Faculty & Class Incharge
    console.log('\n[6] Faculty & Class Incharge Scope');
    const facCls = await request(server, 'GET', '/api/classes', tFaculty);
    assert(facCls.status === 200 && (facCls.data || []).map(c => c.id).join(',') === 'CL_CSE_II', 'Faculty /api/classes scoped strictly to taught class CL_CSE_II');
    const icCls = await request(server, 'GET', '/api/classes', tIncharge);
    assert(icCls.status === 200 && (icCls.data || []).map(c => c.id).join(',') === 'CL_IT_II', 'Class Incharge /api/classes scoped strictly to CL_IT_II');
    const facStr = await request(server, 'GET', '/api/stats/student-strength', tFaculty);
    assert(facStr.status === 403, 'Faculty denied on /stats/student-strength (403)');

    // 7. Invalid / Missing Auth
    console.log('\n[7] Invalid / Missing Authentication');
    const noAuthCls = await request(server, 'GET', '/api/classes', null);
    const badAuthStr = await request(server, 'GET', '/api/stats/student-strength', 'invalid.token.here');
    assert(noAuthCls.status === 401, 'Unauthenticated /api/classes rejected with 401');
    assert(badAuthStr.status === 401, 'Invalid token on /stats/student-strength rejected with 401');

    // 8. Missing Appointment Registry & DB Errors (Fail Closed)
    console.log('\n[8] Missing Appointment Registry & DB Error Fail-Closed');
    appointmentRegistryMode = 'MISSING_TABLE';
    const missingTblStr = await request(server, 'GET', '/api/stats/student-strength', tCseActive);
    const missingTblNom = await request(server, 'GET', '/api/students/nominal-roll', tCseActive);
    const missingTblStats = await request(server, 'GET', '/api/stats/hod-marks?department=Computer%20Science%20and%20Engineering', tCseActive);
    assert(missingTblStr.status === 403, 'Missing appointment table fails closed (403) on /stats/student-strength');
    assert(missingTblNom.status === 403, 'Missing appointment table fails closed (403) on /students/nominal-roll');
    assert(missingTblStats.status === 403, 'Missing appointment table fails closed (403) on /stats/hod-marks');

    appointmentRegistryMode = 'DB_ERROR';
    const dbErrStr = await request(server, 'GET', '/api/stats/student-strength', tCseActive);
    assert(dbErrStr.status === 500, 'DB error on appointment check fails closed (500) and never authorizes HOD');
    appointmentRegistryMode = 'NORMAL';

    console.log('\n================================================================');
    console.log(`ALL TESTS COMPLETED: ${passCount} passed, ${failCount} failed.`);
    console.log('================================================================');
    server.close();
    process.exit(failCount > 0 ? 1 : 0);
  } catch (err) {
    console.error('Fatal test error:', err);
    server.close();
    process.exit(1);
  }
}

runTests();
