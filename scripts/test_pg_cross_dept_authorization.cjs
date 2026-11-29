/**
 * test_pg_cross_dept_authorization.cjs
 * Fully Isolated Regression Test Suite for PG Cross-Department Student Loading
 * (Subject-Specific Authorization)
 *
 * SAFETY & ISOLATION GUARANTEES:
 * - Purely in-memory mock fixtures; zero connection to MySQL / markhub_db.
 * - Does not read .env or .env.local files.
 * - Zero database writes or schema modifications.
 * - Exercises real Express route and real HMAC authentication verification.
 * - Restores all mocked database methods upon test completion.
 */

const http = require('http');

// Provide in-memory AUTH_SECRET for HMAC token generation/verification (>= 32 chars)
// without loading any .env or .env.local file.
process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_isolated_test_auth_secret_key_32_chars_min!';

// Prevent any database connection or dotenv file loading during module resolution
const dotenv = require('../server/node_modules/dotenv');
const origDotenvConfig = dotenv.config;
dotenv.config = () => ({ parsed: {} });

const mysql = require('../server/node_modules/mysql2/promise');
const origCreatePool = mysql.createPool;
mysql.createPool = () => {
  throw new Error('Database connection disabled for isolated testing');
};

const origConsoleError = console.error;
console.error = () => {};

// Import Express, database proxy, and real routes
const express = require('../server/node_modules/express');
const db = require('../server/db.js').default || require('../server/db.js');
const studentRoutes = require('../server/routes/students.js').default || require('../server/routes/students.js');
const { generateAuthToken, computePasswordFingerprint } = require('../server/routes/auth.js');

// Restore dotenv, mysql pool creator, and console.error
console.error = origConsoleError;
dotenv.config = origDotenvConfig;
mysql.createPool = origCreatePool;

// In-Memory Controlled Fixtures
const fixtures = {
  classes: [
    { id: 'CL_1795140566', name: 'ME I CSE', department: 'Computer Science and Engineering' },
    { id: 'CL_CSE_III', name: 'BE CSE III', department: 'Computer Science and Engineering' },
    { id: 'CL001', name: 'B.Tech IT IV', department: 'Information Technology' }
  ],
  subjects: [
    { id: 'SUB_1795140621', name: 'ADCD', class_id: 'CL_1795140566', faculty_id: 'FAC001' },
    { id: 'SUB_ANOTHER', name: 'Advanced Algorithms', class_id: 'CL_1795140566', faculty_id: 'FAC999' }
  ],
  staffs: [
    { id: 'ADM001', name: 'Admin User', role: 'admin', department: 'College Administration' },
    { id: 'FAC001', name: 'Dr. IT HOD', role: 'hod', department: 'Information Technology' },
    { id: 'FAC071', name: 'Dr. Civil HOD', role: 'hod', department: 'Civil Engineering' }
  ],
  students: [
    { id: 'STU_1795141478', s_no: 1, roll_no: '25ME001', name: 'prathap', class_id: 'CL_1795140566' },
    { id: 'STU_IT_001', s_no: 1, roll_no: '21IT001', name: 'Home Student IT', class_id: 'CL001' }
  ]
};

let testCount = 0;
let passCount = 0;

function assert(condition, testName) {
  testCount++;
  if (condition) {
    passCount++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ✗ [FAIL] ${testName}`);
    throw new Error(`Assertion failed: ${testName}`);
  }
}

async function runTests() {
  console.log('================================================================');
  console.log('MARKHUB: ISOLATED PG CROSS-DEPT AUTHORIZATION REGRESSION TESTS');
  console.log('Mode: In-Memory Mock Fixtures | Database: Disconnected (Zero DB)');
  console.log('================================================================\n');

  // Intercept and mock database calls with controlled in-memory responses
  const originalDbExecute = db.execute;
  const originalDbQuery = db.query;
  const originalDbGetConnection = db.getConnection;

  const executedQueries = [];

  db.execute = async (sql, params = []) => {
    executedQueries.push({ sql, params });

    // 1. Subject lookup: SELECT id, class_id, faculty_id FROM subjects WHERE id = ? LIMIT 1
    if (sql.includes('FROM subjects')) {
      const subjectId = params[0];
      const match = fixtures.subjects.find(s => s.id === subjectId);
      return [match ? [{ id: match.id, class_id: match.class_id, faculty_id: match.faculty_id }] : [], []];
    }

    // 2. Staff lookup: resolveActingStaff & students route & getDepartmentHod
    if (sql.includes('FROM staffs')) {
      if (sql.includes('SELECT password FROM staffs WHERE id = ? OR LOWER(email) = ?')) {
        return [[], []];
      }
      if (sql.includes("role = 'hod'")) {
        const found = fixtures.staffs.filter(st =>
          st.role === 'hod' &&
          params.some(p => {
            const clean = String(p || '').replace(/%/g, '').toLowerCase();
            return clean && String(st.department || '').toLowerCase().includes(clean);
          })
        );
        return [found, []];
      }
      const staffId = params[0];
      const match = fixtures.staffs.find(st => st.id === staffId);
      return [match ? [{ id: match.id, name: match.name, role: match.role, department: match.department, password: match.password || 'validpass123' }] : [], []];
    }

    // 3. Class lookup: SELECT id, name, department FROM classes WHERE id = ? LIMIT 1
    if (sql.includes('FROM classes')) {
      const classId = params[0];
      const match = fixtures.classes.find(c => c.id === classId);
      return [match ? [{ id: match.id, name: match.name, department: match.department }] : [], []];
    }

    // 4. Student roster lookup: SELECT id, s_no, roll_no, name, class_id FROM students ...
    if (sql.includes('FROM students')) {
      let filtered = fixtures.students;
      if (sql.includes('WHERE class_id = ?') && params.length > 0) {
        const classId = params[0];
        filtered = fixtures.students.filter(s => s.class_id === classId);
      }
      return [filtered.map(s => ({
        id: s.id,
        s_no: s.s_no,
        roll_no: s.roll_no,
        name: s.name,
        class_id: s.class_id
      })), []];
    }

    return [[], []];
  };

  db.query = db.execute;
  db.getConnection = async () => {
    throw new Error('Direct connection prohibited in isolated tests');
  };

  // Mount real Express student route on isolated HTTP server
  const app = express();
  app.use(express.json());
  app.use('/api/students', studentRoutes);

  let server;
  let port;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve();
    });
  });

  function makeRequest(path, token) {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: '127.0.0.1',
        port: port,
        path: path,
        method: 'GET',
        headers: {}
      };
      if (token) {
        options.headers['Authorization'] = `Bearer ${token}`;
      }
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          let data;
          try {
            data = JSON.parse(body);
          } catch {
            data = body;
          }
          resolve({ status: res.statusCode, body: data });
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  try {
    const defaultPwf = computePasswordFingerprint('validpass123');
    const tokenAssignedHod = generateAuthToken({ id: 'FAC001', role: 'hod', pwf: defaultPwf });
    const tokenCivilHod = generateAuthToken({ id: 'FAC071', role: 'hod', pwf: defaultPwf });
    const tokenAdmin = generateAuthToken({ id: 'ADM001', role: 'admin', pwf: defaultPwf });

    console.log('[BASELINE FIXTURE INTEGRITY]');
    assert(fixtures.classes.some(c => c.id === 'CL_1795140566' && c.name === 'ME I CSE'), 'Fixture: Class ME I CSE (CL_1795140566) is configured');
    assert(fixtures.subjects.some(s => s.id === 'SUB_1795140621' && s.class_id === 'CL_1795140566' && s.faculty_id === 'FAC001'), 'Fixture: Subject SUB_1795140621 belongs to CL_1795140566 and assigned to FAC001');
    assert(fixtures.staffs.some(st => st.id === 'FAC001' && st.role === 'hod' && st.department === 'Information Technology'), 'Fixture: FAC001 is HOD of Information Technology');
    assert(fixtures.staffs.some(st => st.id === 'FAC071' && st.role === 'hod' && st.department === 'Civil Engineering'), 'Fixture: FAC071 is HOD of Civil Engineering');
    assert(fixtures.students.some(s => s.id === 'STU_1795141478' && s.class_id === 'CL_1795140566' && s.name === 'prathap'), 'Fixture: Student STU_1795141478 (prathap) is enrolled in CL_1795140566');
    assert(fixtures.classes.some(c => c.id === 'CL001' && c.department === 'Information Technology'), 'Fixture: Home IT class CL001 is configured');
    assert(fixtures.students.some(s => s.id === 'STU_IT_001' && s.class_id === 'CL001'), 'Fixture: Student STU_IT_001 is enrolled in home IT class CL001');

    console.log('\n[TEST SUITE 1] Assigned Cross-Department HOD (FAC001 for SUB_1795140621 in CL_1795140566)');
    const res1 = await makeRequest('/api/students?classId=CL_1795140566&subjectId=SUB_1795140621', tokenAssignedHod);
    assert(res1.status === 200, 'Cross-department assigned HOD receives HTTP 200 OK');
    assert(Array.isArray(res1.body) && res1.body.length === 1, 'Returns student roster array with exactly 1 student');
    assert(res1.body[0].id === 'STU_1795141478' && res1.body[0].name === 'prathap', 'Returns correct enrolled student STU_1795141478 (prathap)');

    console.log('\n[TEST SUITE 2] Unassigned Cross-Department HOD (Civil HOD FAC071 Access Denied)');
    const res2 = await makeRequest('/api/students?classId=CL_1795140566&subjectId=SUB_1795140621', tokenCivilHod);
    assert(res2.status === 403, 'Cross-department unassigned HOD receives HTTP 403 Forbidden');
    assert(res2.body?.error && res2.body.error.includes('Access denied'), 'Returns proper access denial error message');

    console.log('\n[TEST SUITE 3] Mismatched Class and Subject IDs (Tamper/Stale Request Protection)');
    const res3 = await makeRequest('/api/students?classId=CL_CSE_III&subjectId=SUB_1795140621', tokenAssignedHod);
    assert(res3.status === 403, 'Mismatched classId and subjectId rejected with HTTP 403 Forbidden');

    console.log('\n[TEST SUITE 4] Non-Existent Subject ID (Database Validation)');
    const res4 = await makeRequest('/api/students?classId=CL_1795140566&subjectId=SUB_NONEXISTENT_FORGED', tokenAssignedHod);
    assert(res4.status === 403, 'Non-existent subject ID rejected with HTTP 403 Forbidden');

    console.log('\n[TEST SUITE 5] Missing Subject ID for Cross-Department Class (Strict Fallback)');
    const res5 = await makeRequest('/api/students?classId=CL_1795140566', tokenAssignedHod);
    assert(res5.status === 403, 'Missing subjectId falls back to HOD department check and denies cross-dept access with HTTP 403');

    console.log('\n[TEST SUITE 6] Home Department HOD Access Without Subject ID (Backward Compatibility)');
    const res6 = await makeRequest('/api/students?classId=CL001', tokenAssignedHod);
    assert(res6.status === 200, 'Home department class access without subjectId succeeds with HTTP 200 OK');
    assert(Array.isArray(res6.body) && res6.body.length === 1, 'Returns student roster of home department class');
    assert(res6.body[0].id === 'STU_IT_001', 'Returns correct enrolled student STU_IT_001 for home department class');

    console.log('\n[TEST SUITE 7] Admin Role Access (Unrestricted Universal Access)');
    const res7 = await makeRequest('/api/students?classId=CL_1795140566', tokenAdmin);
    assert(res7.status === 200, 'Admin can access any class students with HTTP 200 OK');
    assert(Array.isArray(res7.body) && res7.body.length === 1, 'Admin receives the enrolled student roster');
    assert(res7.body[0].id === 'STU_1795141478', 'Admin receives student STU_1795141478');

    console.log('\n[TEST SUITE 8] Client Faculty Impersonation Prevention');
    // Scenario A: Unassigned HOD supplies query parameter facultyId=FAC001 to attempt spoofing
    const res8a = await makeRequest(
      '/api/students?classId=CL_1795140566&subjectId=SUB_1795140621&facultyId=FAC001',
      tokenCivilHod
    );
    assert(res8a.status === 403, 'Client supplying query param facultyId=FAC001 is rejected with HTTP 403 Forbidden');

    // Scenario B: Unassigned HOD supplies query parameter faculty_id=FAC001 to attempt spoofing
    const res8b = await makeRequest(
      '/api/students?classId=CL_1795140566&subjectId=SUB_1795140621&faculty_id=FAC001',
      tokenCivilHod
    );
    assert(res8b.status === 403, 'Client supplying query param faculty_id=FAC001 is rejected with HTTP 403 Forbidden');

    // Scenario C: Assigned HOD FAC001 attempts to access subject assigned to another faculty (FAC999)
    const res8c = await makeRequest(
      '/api/students?classId=CL_1795140566&subjectId=SUB_ANOTHER',
      tokenAssignedHod
    );
    assert(res8c.status === 403, 'Faculty attempting to use another faculty member subject ID is rejected with HTTP 403 Forbidden');

    console.log('\n[VERIFICATION OF ZERO DATABASE WRITES]');
    const hasWriteQuery = executedQueries.some(q =>
      /^\s*(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)/i.test(q.sql)
    );
    assert(!hasWriteQuery, 'Zero database write queries executed during test run');
    assert(executedQueries.length > 0, `Executed ${executedQueries.length} read-only mocked queries successfully`);

    console.log('\n================================================================');
    console.log(`ALL TESTS PASSED: ${passCount} / ${testCount} assertions verified.`);
    console.log('100% Isolated From Production DB. Zero DB Connections or Writes.');
    console.log('================================================================\n');

  } finally {
    // Restore original database methods
    db.execute = originalDbExecute;
    db.query = originalDbQuery;
    db.getConnection = originalDbGetConnection;

    // Clean server termination
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Test suite failed:', err);
    process.exit(1);
  });
