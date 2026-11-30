/**
 * test_class_incharge_assignment.cjs
 * Regression test suite for Class In-charge assignment resolution across
 * coordinatorMatch.js, auth.js (/login), marks.js re-exports, and stats.js (/assessment-status).
 *
 * 100% isolated in-memory mock fixtures; zero live DB connection.
 */

const assert = require('assert');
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

function makeRequest(server, method, path, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const opts = {
      hostname: '127.0.0.1',
      port: addr.port,
      path,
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
  const dbMod = await import('../server/db.js');
  const db = dbMod.default;
  const { canonicalizePersonName, isStaffClassIncharge } = await import('../server/utils/coordinatorMatch.js');
  const marksMod = await import('../server/routes/marks.js');
  const authRouter = (await import('../server/routes/auth.js')).default;
  const statsRouter = (await import('../server/routes/stats.js')).default;

  const mockClasses = [
    { id: 'C_SH_AIDS_1', name: 'I Year AI & DS', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Ms.D.I.Amirtha,TF/Eng', asst_coordinator: null },
    { id: 'C_SH_CIVIL_1', name: 'I Year Civil', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Dr.P.Diana, AP/Phy', asst_coordinator: null },
    { id: 'C_SH_CSE_A_1', name: 'I Year CSE A', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Mrs.N.Shanmuga Priya TF/Maths', asst_coordinator: null },
    { id: 'C_SH_ECE_1', name: 'I Year ECE', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Dr.P.Anto Christy, AP/Phy', asst_coordinator: null },
    { id: 'C_SH_EEE_1', name: 'I Year EEE', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Mrs.K.Amuthavalli, TF/Maths', asst_coordinator: null },
    { id: 'C_SH_IT_1', name: 'I Year IT', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Mrs.K.Amuthavalli TF/Maths', asst_coordinator: null },
    { id: 'C_SH_MECH_1', name: 'I Year Mech', department: 'Science and Humanities', year_label: 'I', semester: 1, batch: '2026-2030', academic_year: '2026-2027', class_coordinator: 'Mrs.N.Thisha, AP/Tamil', asst_coordinator: null },
    { id: 'CL_AIDS_III', name: 'AD - III Year - V Sem', department: 'Artificial Intelligence and Data Science', year_label: 'III', semester: 5, batch: '2024-2028', academic_year: '2026-2027', class_coordinator: 'Mrs.M.PAVITHRA', asst_coordinator: 'Mrs. S.SUNITHA' },
    { id: 'CL_MECH_III', name: 'MECH - III Year - V Sem', department: 'Mechanical Engineering', year_label: 'III', semester: 5, batch: '2024-2028', academic_year: '2026-2027', class_coordinator: 'Mr.P.Surulimani', asst_coordinator: 'Mr.G.Arunkumar' },
  ];

  const mockStaffs = [
    { id: 'S_THISHA', name: 'Mrs.N.Thisha', short_name: 'NT', designation: 'AP/Tamil', role: 'class_coordinator', class_role: null, department: 'Science and Humanities', email: 'thisha.tamil@nscet.org', password: 'pw_thisha', employee_id: 'SH010', is_password_changed: 1 },
    { id: 'S_ANTO', name: 'Dr.P.Anto Christy', short_name: 'PAC', designation: 'AP/Phy', role: 'class_coordinator', class_role: null, department: 'Science and Humanities', email: 'anto.phy@nscet.org', password: 'pw_anto', employee_id: 'SH005', is_password_changed: 1 },
    { id: 'S_AMUTHAVALLI', name: 'Mrs.K.Amuthavalli', short_name: 'KA', designation: 'TF/Maths', role: 'class_coordinator', class_role: null, department: 'Science and Humanities', email: 'amuthavalli.maths@nscet.org', password: 'pw_amutha', employee_id: 'SH006', is_password_changed: 1 },
    { id: 'S_RICHARD', name: 'Mr.M.Richard', short_name: 'MR', designation: 'AP/Eng', role: 'faculty', class_role: null, department: 'Science and Humanities', email: 'richard.eng@nscet.org', password: 'pw_richard', employee_id: 'SH015', is_password_changed: 1 },
    { id: 'FAC_AIDS_102', name: 'Mrs. M. Pavithra', short_name: 'MP', designation: 'AP', role: 'faculty', class_role: 'Class Coordinator', department: 'Artificial Intelligence and Data Science', email: 'pavithra@nscet.org', password: 'pw_pavithra', employee_id: 'AD002', is_password_changed: 1 },
    { id: 'FAC022', name: 'Mrs. S. Sunitha', short_name: 'SS', designation: 'AP', role: 'faculty', class_role: 'Assistant Coordinator', department: 'Artificial Intelligence and Data Science', email: 'sunitha@nscet.org', password: 'pw_sunitha', employee_id: 'AD003', is_password_changed: 1 },
    { id: 'FAC_MECH_101', name: 'Mr. P. Surulimani', short_name: 'PS', designation: 'AP', role: 'faculty', class_role: 'Class Coordinator', department: 'Mechanical Engineering', email: 'surulimani@nscet.org', password: 'pw_suru', employee_id: 'ME001', is_password_changed: 1 },
  ];

  // Install in-memory DB mock
  db.execute = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    if (q.includes('FROM staffs WHERE LOWER(email) = LOWER(?) AND password = ?')) {
      const email = String(params[0] || '').toLowerCase();
      const pw = String(params[1] || '');
      return [mockStaffs.filter(s => s.email.toLowerCase() === email && s.password === pw)];
    }
    if (q.includes('SELECT id, name, department, year_label') && q.includes('FROM classes')) {
      return [mockClasses];
    }
    if (q.includes('SELECT id, class_coordinator, asst_coordinator FROM classes')) {
      return [mockClasses];
    }
    if (q.includes('SELECT class_role FROM staffs WHERE id = ?')) {
      const id = String(params[0] || '');
      return [mockStaffs.filter(s => s.id === id).map(s => ({ class_role: s.class_role }))];
    }
    if (q.includes('FROM staffs WHERE id = ?')) {
      const id = String(params[0] || '');
      return [mockStaffs.filter(s => s.id === id)];
    }
    if (q.includes('FROM department_hod_appointments')) {
      return [[]];
    }
    if (q.includes('FROM subjects s')) {
      return [[]];
    }
    return [[]];
  };

  db.query = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    if (q.includes('SELECT id FROM staffs WHERE id = ? OR email = ?')) {
      const id = String(params[0] || '');
      return [mockStaffs.filter(s => s.id === id).map(s => ({ id: s.id }))];
    }
    if (q.includes('FROM subjects') && q.includes('WHERE faculty_id IN')) {
      return [[]];
    }
    if (q.includes('FROM subjects s') && q.includes('JOIN classes c')) {
      return [[]];
    }
    return [[]];
  };

  console.log('\n=== Suite 1: Unit Tests for coordinatorMatch & marks.js Re-exports ===');

  test('marks.js re-exports the exact same canonicalizePersonName & isStaffClassIncharge', () => {
    assert.strictEqual(marksMod.canonicalizePersonName, canonicalizePersonName);
    assert.strictEqual(marksMod.isStaffClassIncharge, isStaffClassIncharge);
  });

  test('Thisha matches C_SH_MECH_1 (with designation AP/Tamil)', () => {
    const thisha = mockStaffs.find(s => s.id === 'S_THISHA');
    const mech = mockClasses.find(c => c.id === 'C_SH_MECH_1');
    assert.strictEqual(isStaffClassIncharge(mech, thisha), true);
  });

  test('Thisha does NOT match C_SH_ECE_1 (2-char short_name NT must not match P.Anto)', () => {
    const thisha = mockStaffs.find(s => s.id === 'S_THISHA');
    const ece = mockClasses.find(c => c.id === 'C_SH_ECE_1');
    assert.strictEqual(isStaffClassIncharge(ece, thisha), false);
  });

  test('Dr.P.Anto Christy matches C_SH_ECE_1 and does NOT match C_SH_MECH_1', () => {
    const anto = mockStaffs.find(s => s.id === 'S_ANTO');
    const ece = mockClasses.find(c => c.id === 'C_SH_ECE_1');
    const mech = mockClasses.find(c => c.id === 'C_SH_MECH_1');
    assert.strictEqual(isStaffClassIncharge(ece, anto), true);
    assert.strictEqual(isStaffClassIncharge(mech, anto), false);
  });

  test('Mr.M.Richard (short_name MR) does NOT falsely match any Mrs.* coordinator', () => {
    const richard = mockStaffs.find(s => s.id === 'S_RICHARD');
    const matches = mockClasses.filter(c => isStaffClassIncharge(c, richard));
    assert.strictEqual(matches.length, 0);
  });

  test('Mrs.K.Amuthavalli retains BOTH legitimate assignments (C_SH_EEE_1 and C_SH_IT_1)', () => {
    const amutha = mockStaffs.find(s => s.id === 'S_AMUTHAVALLI');
    const matches = mockClasses.filter(c => isStaffClassIncharge(c, amutha)).map(c => c.id);
    assert.deepStrictEqual(matches, ['C_SH_EEE_1', 'C_SH_IT_1']);
  });

  test('Other coordinators and assistant coordinators match accurately (Pavithra, Sunitha, Surulimani)', () => {
    const pavithra = mockStaffs.find(s => s.id === 'FAC_AIDS_102');
    const sunitha = mockStaffs.find(s => s.id === 'FAC022');
    const surulimani = mockStaffs.find(s => s.id === 'FAC_MECH_101');
    const aids3 = mockClasses.find(c => c.id === 'CL_AIDS_III');
    const mech3 = mockClasses.find(c => c.id === 'CL_MECH_III');
    assert.strictEqual(isStaffClassIncharge(aids3, pavithra), true);
    assert.strictEqual(isStaffClassIncharge(aids3, sunitha), true);
    assert.strictEqual(isStaffClassIncharge(mech3, surulimani), true);
    assert.strictEqual(isStaffClassIncharge(mech3, pavithra), false);
  });

  console.log('\n=== Suite 2: Integration Tests (/api/auth/login -> /api/stats/assessment-status) ===');

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/stats', statsRouter);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  let thishaToken = '';

  await asyncTest('POST /api/auth/login for Thisha returns only C_SH_MECH_1 as coordinatedClassId and coordinatedClasses', async () => {
    const res = await makeRequest(server, 'POST', '/api/auth/login', {}, {
      email: 'thisha.tamil@nscet.org',
      password: 'pw_thisha',
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.user.isClassCoordinator, true);
    assert.strictEqual(res.body.user.coordinatedClassId, 'C_SH_MECH_1');
    assert.deepStrictEqual(res.body.user.coordinatedClasses.map(c => c.id), ['C_SH_MECH_1']);
    thishaToken = res.body.token;
    assert.ok(thishaToken && thishaToken.length > 10);
  });

  await asyncTest('GET /api/stats/assessment-status?classId=C_SH_MECH_1 with Thisha token succeeds (200)', async () => {
    const res = await makeRequest(server, 'GET', '/api/stats/assessment-status?classId=C_SH_MECH_1', {
      Authorization: `Bearer ${thishaToken}`,
    });
    assert.strictEqual(res.status, 200);
  });

  await asyncTest('GET /api/stats/assessment-status?classId=C_SH_ECE_1 with Thisha token returns 403 Forbidden', async () => {
    const res = await makeRequest(server, 'GET', '/api/stats/assessment-status?classId=C_SH_ECE_1', {
      Authorization: `Bearer ${thishaToken}`,
    });
    assert.strictEqual(res.status, 403);
    assert.ok(String(res.body.error || '').includes('not assigned as coordinator'));
  });

  await asyncTest('POST /api/auth/login for Amuthavalli retains both C_SH_EEE_1 and C_SH_IT_1', async () => {
    const res = await makeRequest(server, 'POST', '/api/auth/login', {}, {
      email: 'amuthavalli.maths@nscet.org',
      password: 'pw_amutha',
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.user.isClassCoordinator, true);
    assert.deepStrictEqual(res.body.user.coordinatedClasses.map(c => c.id), ['C_SH_EEE_1', 'C_SH_IT_1']);
    assert.strictEqual(res.body.user.coordinatedClassId, 'C_SH_EEE_1');
  });

  await asyncTest('POST /api/auth/login for Mr.M.Richard (short_name MR) has zero coordinatedClasses', async () => {
    const res = await makeRequest(server, 'POST', '/api/auth/login', {}, {
      email: 'richard.eng@nscet.org',
      password: 'pw_richard',
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.user.isClassCoordinator, false);
    assert.strictEqual(res.body.user.coordinatedClassId, null);
    assert.deepStrictEqual(res.body.user.coordinatedClasses, []);
  });

  server.close();
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
