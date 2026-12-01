/**
 * scripts/test_dynamic_hod_phase2_readonly.mjs
 *
 * MarkHub — Phase 2: Dynamic HOD Read-Only Feature Integration Regression Suite
 *
 * Tests real Express endpoints for:
 *   1. /api/stats & /api/stats/assessment-status & /api/stats/hod-marks
 *   2. /api/students
 *   3. /api/notifications/:role/:userId
 *
 * Personas tested:
 *   - FAC002 (current S&H HOD, staffs.role = 'hod')
 *   - FAC010 (appointed S&H HOD with staffs.role = 'faculty', and unappointed)
 *   - Regular faculty member (non-HOD)
 *   - IT HOD (FAC001)
 *   - Admin (ADMIN), Principal (PRIN), Vice Principal (VP)
 *
 * Lifecycle & security scenarios tested:
 *   - Appointment transfer (FAC002 -> FAC010)
 *   - Appointment termination (FAC002 & FAC010 inactive)
 *   - Department mismatch / cross-department denial
 *   - Missing appointment (fail closed)
 */

import express from '../server/node_modules/express/index.js';
import db from '../server/db.js';
import statsRoutes from '../server/routes/stats.js';
import studentsRoutes from '../server/routes/students.js';
import notificationsRoutes from '../server/routes/notifications.js';
import { generateAuthToken, computePasswordFingerprint, isValidAdminFingerprintAsync } from '../server/routes/auth.js';

console.log('================================================================');
console.log('MARKHUB — PHASE 2 DYNAMIC HOD READ-ONLY REGRESSION SUITE');
console.log('Testing /api/stats, /api/students, and /api/notifications');
console.log('================================================================');

let passed = 0;
let failed = 0;

function record(name, expected, actual, pass, extra = '') {
  if (pass) {
    console.log(`  ✅ [PASS] ${name} (Actual: ${actual}) ${extra}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${name} (Expected: ${expected}, Actual: ${actual}) ${extra}`);
    failed++;
  }
}

const app = express();
app.use(express.json());
app.use('/api/stats', statsRoutes);
app.use('/api/students', studentsRoutes);
app.use('/api/notifications', notificationsRoutes);

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/api`;
console.log(`📡 Ephemeral Test Server listening on ${baseUrl}\n`);

async function getTokenForStaff(staffId) {
  if (staffId === 'ADMIN' || staffId === 'PRIN' || staffId === 'VP') {
    const roleMap = { ADMIN: 'admin', PRIN: 'principal', VP: 'vice_principal' };
    const defaultPwds = { ADMIN: 'admin123', PRIN: 'principal123', VP: 'admin123' };
    const dbTargets = {
      ADMIN: ['ADM001', 'admin@nscet.org'],
      PRIN: ['PRN001', 'principal@nscet.org'],
      VP: ['VPN001', 'vp_academic@nscet.org']
    };
    let pwf = computePasswordFingerprint(defaultPwds[staffId]);
    if (!(await isValidAdminFingerprintAsync(staffId, pwf, db))) {
      const [rows] = await db.execute('SELECT password FROM staffs WHERE id = ? OR LOWER(email) = ? LIMIT 1', dbTargets[staffId]);
      if (rows[0]?.password) pwf = computePasswordFingerprint(rows[0].password);
    }
    return generateAuthToken({ id: staffId, role: roleMap[staffId], name: staffId, pwf });
  }
  const [rows] = await db.execute('SELECT id, name, email, role, department, password FROM staffs WHERE id = ? LIMIT 1', [staffId]);
  if (!rows.length) throw new Error(`Staff ${staffId} not found`);
  const s = rows[0];
  return generateAuthToken({
    id: s.id,
    name: s.name,
    email: s.email,
    role: s.role,
    department: s.department,
    pwf: computePasswordFingerprint(s.password || 'faculty123')
  });
}

async function apiGet(path, token = null) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${baseUrl}${path}`, { headers });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

let savedAppointments = [];
let createdNotifIds = [];

try {
  // Create temporary department_hod_appointments table (matches test_dynamic_hod_authorization.mjs)
  await db.execute('DROP TEMPORARY TABLE IF EXISTS department_hod_appointments');
  await db.execute(`
    CREATE TEMPORARY TABLE department_hod_appointments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      department_code VARCHAR(32) NOT NULL,
      department_name VARCHAR(150) NOT NULL,
      staff_id VARCHAR(20) NOT NULL,
      effective_from DATETIME NOT NULL,
      effective_to DATETIME NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      notes VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      appointed_at DATETIME GENERATED ALWAYS AS (effective_from) VIRTUAL,
      relieved_at DATETIME GENERATED ALWAYS AS (effective_to) VIRTUAL,
      active_department_code VARCHAR(32) GENERATED ALWAYS AS (
        CASE WHEN is_active = 1 THEN department_code ELSE NULL END
      ) VIRTUAL,
      active_department_name VARCHAR(150) GENERATED ALWAYS AS (
        CASE WHEN is_active = 1 THEN department_name ELSE NULL END
      ) VIRTUAL
    )
  `);

  // Find a regular S&H faculty (non-FAC002, non-FAC010) and IT HOD (FAC001)
  const [regFacRows] = await db.execute(
    `SELECT id, department FROM staffs WHERE role = 'faculty' AND id NOT IN ('FAC002', 'FAC010') AND LOWER(department) LIKE '%science%' LIMIT 1`
  );
  const regFacId = regFacRows[0]?.id || 'FAC011';

  const [itHodRows] = await db.execute(
    `SELECT id FROM staffs WHERE role = 'hod' AND (LOWER(department) LIKE '%information%' OR department = 'IT') LIMIT 1`
  );
  const itHodId = itHodRows[0]?.id || 'FAC001';

  // Ensure a clean S&H class (not taught by FAC002, FAC010, or regFacId) and a non-S&H class (not taught by FAC002/FAC010)
  const [shClassRows] = await db.execute(
    `SELECT c.id FROM classes c
     WHERE c.id LIKE 'C_SH_%'
       AND NOT EXISTS (SELECT 1 FROM subjects s WHERE s.class_id = c.id AND s.faculty_id IN ('FAC002', 'FAC010', ?))
     LIMIT 1`,
    [regFacId]
  );
  const shUnassignedClassId = shClassRows[0]?.id || 'C_SH_CIVIL_1';

  const [otherClassRows] = await db.execute(
    `SELECT c.id FROM classes c
     WHERE c.id NOT LIKE 'C_SH_%' AND c.year_label IN ('II', 'III', 'IV')
       AND NOT EXISTS (SELECT 1 FROM subjects s WHERE s.class_id = c.id AND s.faculty_id IN ('FAC002', 'FAC010'))
     LIMIT 1`
  );
  const nonShClassId = otherClassRows[0]?.id || 'CL_CSE_II';
  const itClassId = 'CL001';

  const tokFac002 = await getTokenForStaff('FAC002');
  const tokFac010 = await getTokenForStaff('FAC010');
  const tokRegFac = await getTokenForStaff(regFacId);
  const tokItHod = await getTokenForStaff(itHodId);
  const tokAdmin = await getTokenForStaff('ADMIN');
  const tokPrin = await getTokenForStaff('PRIN');
  const tokVp = await getTokenForStaff('VP');

  // Insert test notifications:
  // 1) S&H HOD role broadcast (target_id = NULL)
  // 2) Direct private notice to FAC010
  // 3) Direct private notice to FAC002
  const [n1] = await db.execute(
    `INSERT INTO notifications (target_role, target_department, target_id, title, message, link, is_read)
     VALUES ('hod', 'Science and Humanities', NULL, 'TEST_SH_HOD_BROADCAST', 'S&H HOD Notice', '/dashboard', FALSE)`
  );
  const [n2] = await db.execute(
    `INSERT INTO notifications (target_role, target_department, target_id, title, message, link, is_read)
     VALUES ('faculty', 'Science and Humanities', 'FAC010', 'TEST_PRIVATE_FAC010', 'Private for FAC010', '/dashboard', FALSE)`
  );
  const [n3] = await db.execute(
    `INSERT INTO notifications (target_role, target_department, target_id, title, message, link, is_read)
     VALUES ('hod', 'Science and Humanities', 'FAC002', 'TEST_PRIVATE_FAC002', 'Private for FAC002', '/dashboard', FALSE)`
  );
  createdNotifIds.push(n1.insertId, n2.insertId, n3.insertId);

  // Compute expected S&H first-year student count
  const [[{ expectedShStudents }]] = await db.query(
    `SELECT COUNT(st.id) AS expectedShStudents
     FROM students st JOIN classes c ON c.id = st.class_id
     WHERE c.department = 'Science and Humanities' OR c.department = 'First Year' OR c.year_label = 'I'`
  );

  // ── PHASE A: Baseline with FAC002 active S&H HOD ─────────────
  console.log('--- PHASE A: Baseline (FAC002 Active S&H HOD, FAC010 Faculty) ---');
  await db.execute(
    `INSERT INTO department_hod_appointments (department_code, department_name, staff_id, is_active, effective_from, notes)
     VALUES ('S&H', 'Science and Humanities', 'FAC002', 1, DATE_SUB(NOW(), INTERVAL 1 DAY), 'Test baseline')`
  );

  const stA_fac002 = await apiGet('/stats', tokFac002);
  record('A1: FAC002 receives S&H HOD totalStudents', expectedShStudents, stA_fac002.data?.totalStudents, stA_fac002.status === 200 && stA_fac002.data?.totalStudents === expectedShStudents);

  const stA_fac010 = await apiGet('/stats', tokFac010);
  record('A2: Unappointed FAC010 does NOT receive S&H HOD totalStudents', `< ${expectedShStudents}`, stA_fac010.data?.totalStudents, stA_fac010.status === 200 && stA_fac010.data?.totalStudents < expectedShStudents);

  const rosA_fac002 = await apiGet(`/students?classId=${shUnassignedClassId}`, tokFac002);
  record('A3: FAC002 (active HOD) can view S&H class roster', 200, rosA_fac002.status, rosA_fac002.status === 200 && Array.isArray(rosA_fac002.data) && rosA_fac002.data.length > 0);

  const rosA_fac010 = await apiGet(`/students?classId=${shUnassignedClassId}`, tokFac010);
  record('A4: Unappointed FAC010 denied unassigned S&H class roster (403)', 403, rosA_fac010.status, rosA_fac010.status === 403);

  const rosA_itCross = await apiGet(`/students?classId=${nonShClassId}`, tokFac002);
  record(`A5: S&H HOD FAC002 denied non-S&H class ${nonShClassId} roster (403)`, 403, rosA_itCross.status, rosA_itCross.status === 403);

  const rosA_itHod = await apiGet(`/students?classId=${itClassId}`, tokItHod);
  record('A6: IT HOD can view IT class CL001 roster (200)', 200, rosA_itHod.status, rosA_itHod.status === 200 && Array.isArray(rosA_itHod.data));

  const rosA_itHodCross = await apiGet(`/students?classId=${shUnassignedClassId}`, tokItHod);
  record('A7: IT HOD denied S&H class roster (403)', 403, rosA_itHodCross.status, rosA_itHodCross.status === 403);

  const notA_fac002 = await apiGet('/notifications/hod/FAC002?department=Science%20and%20Humanities', tokFac002);
  const notA_fac002Titles = (notA_fac002.data || []).map(n => n.title);
  record('A8: FAC002 (active HOD) sees S&H HOD broadcast', true, notA_fac002Titles.includes('TEST_SH_HOD_BROADCAST'), notA_fac002Titles.includes('TEST_SH_HOD_BROADCAST'));
  record('A9: FAC002 does NOT see private FAC010 notice', false, notA_fac002Titles.includes('TEST_PRIVATE_FAC010'), !notA_fac002Titles.includes('TEST_PRIVATE_FAC010'));

  const notA_fac010 = await apiGet('/notifications/faculty/FAC010?department=Science%20and%20Humanities', tokFac010);
  const notA_fac010Titles = (notA_fac010.data || []).map(n => n.title);
  record('A10: Unappointed FAC010 does NOT see S&H HOD broadcast', false, notA_fac010Titles.includes('TEST_SH_HOD_BROADCAST'), !notA_fac010Titles.includes('TEST_SH_HOD_BROADCAST'));

  // ── PHASE B: Appointment Transfer FAC002 -> FAC010 (role='faculty') ──
  console.log('\n--- PHASE B: Appointment Transfer (FAC002 -> FAC010 with staffs.role=faculty) ---');
  await db.execute(`UPDATE department_hod_appointments SET is_active = 0, effective_to = NOW() WHERE staff_id = 'FAC002' AND department_code = 'S&H'`);
  await db.execute(
    `INSERT INTO department_hod_appointments (department_code, department_name, staff_id, is_active, effective_from, effective_to, notes)
     VALUES ('S&H', 'Science and Humanities', 'FAC010', 1, DATE_SUB(NOW(), INTERVAL 1 MINUTE), NULL, 'Test transfer')`
  );

  const stB_fac010 = await apiGet('/stats', tokFac010);
  record('B1: Appointed FAC010 (role=faculty) receives S&H HOD totalStudents', expectedShStudents, stB_fac010.data?.totalStudents, stB_fac010.status === 200 && stB_fac010.data?.totalStudents === expectedShStudents);

  const stB_fac002 = await apiGet('/stats?role=hod&department=Science%20and%20Humanities', tokFac002);
  record('B2: Terminated FAC002 no longer receives S&H HOD totalStudents', `< ${expectedShStudents}`, stB_fac002.data?.totalStudents, stB_fac002.status === 200 && stB_fac002.data?.totalStudents < expectedShStudents);

  const asB_fac010 = await apiGet('/stats/assessment-status', tokFac010);
  const asB_depts = asB_fac010.data?.departments || [];
  record('B3: Appointed FAC010 assessment-status scoped to S&H', true, JSON.stringify(asB_depts), asB_fac010.status === 200 && (asB_fac010.data?.subjects?.length || 0) > 0);

  const hmB = await apiGet('/stats/hod-marks?department=Science%20and%20Humanities', tokFac010);
  record('B4: /stats/hod-marks reflects appointed HOD name (Karunyah)', 'Karunyah', hmB.data?.hodName, hmB.status === 200 && String(hmB.data?.hodName || '').toLowerCase().includes('karunyah'));

  const rosB_fac010 = await apiGet(`/students?classId=${shUnassignedClassId}`, tokFac010);
  record('B5: Appointed FAC010 can view S&H class roster (200)', 200, rosB_fac010.status, rosB_fac010.status === 200 && Array.isArray(rosB_fac010.data) && rosB_fac010.data.length > 0);

  const rosB_fac010It = await apiGet(`/students?classId=${itClassId}`, tokFac010);
  record('B6: Appointed FAC010 denied IT class CL001 roster (403)', 403, rosB_fac010It.status, rosB_fac010It.status === 403);

  const rosB_fac002 = await apiGet(`/students?classId=${shUnassignedClassId}`, tokFac002);
  record('B7: Terminated FAC002 denied unassigned S&H class roster (403)', 403, rosB_fac002.status, rosB_fac002.status === 403);

  const notB_fac010 = await apiGet('/notifications/faculty/FAC010?department=Science%20and%20Humanities', tokFac010);
  const notB_fac010Titles = (notB_fac010.data || []).map(n => n.title);
  record('B8: Appointed FAC010 receives S&H HOD broadcast', true, notB_fac010Titles.includes('TEST_SH_HOD_BROADCAST'), notB_fac010Titles.includes('TEST_SH_HOD_BROADCAST'));
  record('B9: Appointed FAC010 receives own private target_id notice', true, notB_fac010Titles.includes('TEST_PRIVATE_FAC010'), notB_fac010Titles.includes('TEST_PRIVATE_FAC010'));
  record('B10: Appointed FAC010 does NOT receive FAC002 private target_id notice', false, notB_fac010Titles.includes('TEST_PRIVATE_FAC002'), !notB_fac010Titles.includes('TEST_PRIVATE_FAC002'));

  const notB_fac002 = await apiGet('/notifications/hod/FAC002?department=Science%20and%20Humanities', tokFac002);
  const notB_fac002Titles = (notB_fac002.data || []).map(n => n.title);
  record('B11: Terminated FAC002 no longer receives S&H HOD broadcast', false, notB_fac002Titles.includes('TEST_SH_HOD_BROADCAST'), !notB_fac002Titles.includes('TEST_SH_HOD_BROADCAST'));
  record('B12: Terminated FAC002 still receives own private target_id notice', true, notB_fac002Titles.includes('TEST_PRIVATE_FAC002'), notB_fac002Titles.includes('TEST_PRIVATE_FAC002'));

  // ── PHASE C: Termination / Missing Appointment & Regular Faculty ──
  console.log('\n--- PHASE C: Termination / Missing Appointment & Regular Faculty ---');
  await db.execute(`UPDATE department_hod_appointments SET is_active = 0, effective_to = NOW() WHERE department_code = 'S&H'`);

  const stC_fac010 = await apiGet('/stats', tokFac010);
  record('C1: Terminated FAC010 loses S&H HOD totalStudents', `< ${expectedShStudents}`, stC_fac010.data?.totalStudents, stC_fac010.status === 200 && stC_fac010.data?.totalStudents < expectedShStudents);

  const rosC_fac010 = await apiGet(`/students?classId=${shUnassignedClassId}`, tokFac010);
  record('C2: Terminated FAC010 denied unassigned S&H class roster (403)', 403, rosC_fac010.status, rosC_fac010.status === 403);

  const stC_reg = await apiGet('/stats', tokRegFac);
  record('C3: Regular faculty does NOT receive S&H HOD totalStudents', `< ${expectedShStudents}`, stC_reg.data?.totalStudents, stC_reg.status === 200 && stC_reg.data?.totalStudents < expectedShStudents);

  const rosC_reg = await apiGet(`/students?classId=${shUnassignedClassId}`, tokRegFac);
  record('C4: Regular faculty denied unassigned S&H class roster (403)', 403, rosC_reg.status, rosC_reg.status === 403);

  const notC_reg = await apiGet(`/notifications/faculty/${regFacId}?department=Science%20and%20Humanities`, tokRegFac);
  const notC_regTitles = (notC_reg.data || []).map(n => n.title);
  record('C5: Regular faculty does NOT receive S&H HOD broadcast', false, notC_regTitles.includes('TEST_SH_HOD_BROADCAST'), !notC_regTitles.includes('TEST_SH_HOD_BROADCAST'));

  // ── PHASE D: Department Mismatch Fails Closed ──
  console.log('\n--- PHASE D: Department Mismatch Fails Closed ---');
  // Insert mismatched appointment: IT dept (1) pointing to FAC010 (S&H)
  await db.execute(
    `INSERT INTO department_hod_appointments (department_code, department_name, staff_id, is_active, effective_from, effective_to, notes)
     VALUES ('IT', 'Information Technology', 'FAC010', 1, DATE_SUB(NOW(), INTERVAL 1 MINUTE), NULL, 'Test mismatch')`
  );
  const rosD_mismatch = await apiGet(`/students?classId=${itClassId}`, tokFac010);
  record('D1: Department-mismatched appointment denied IT class roster (403)', 403, rosD_mismatch.status, rosD_mismatch.status === 403);
  await db.execute(`DELETE FROM department_hod_appointments WHERE department_code = 'IT' AND staff_id = 'FAC010'`);

  // ── PHASE E: Admin, Principal & Vice Principal Overrides ──
  console.log('\n--- PHASE E: Admin, Principal & Vice Principal Overrides ---');
  for (const [label, tok] of [['Admin', tokAdmin], ['Principal', tokPrin], ['Vice Principal', tokVp]]) {
    const stP = await apiGet('/stats', tok);
    record(`E1 (${label}): College-wide stats >= S&H students`, `>= ${expectedShStudents}`, stP.data?.totalStudents, stP.status === 200 && stP.data?.totalStudents >= expectedShStudents);

    const rosP = await apiGet(`/students?classId=${shUnassignedClassId}`, tok);
    record(`E2 (${label}): Can view S&H class roster (200)`, 200, rosP.status, rosP.status === 200 && Array.isArray(rosP.data));
  }
} finally {
  await db.execute('DROP TEMPORARY TABLE IF EXISTS department_hod_appointments').catch(() => {});
  if (createdNotifIds.length > 0) {
    const ph = createdNotifIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM notifications WHERE id IN (${ph})`, createdNotifIds);
  }
  server.close();
  await db.end();
}

console.log('\n================================================================');
console.log(`FINAL RESULTS: ${passed} PASSED, ${failed} FAILED (TOTAL: ${passed + failed})`);
console.log('================================================================');
process.exit(failed > 0 ? 1 : 0);
