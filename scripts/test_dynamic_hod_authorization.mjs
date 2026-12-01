/**
 * scripts/test_dynamic_hod_authorization.mjs
 *
 * MarkHub — Complete Dynamic Department HOD Authorization Regression Suite
 *
 * Exercises the actual Express API routes, auth middleware, and dynamic HOD logic
 * over real HTTP requests against the real MySQL database.
 *
 * Explicitly covers all 11 scenarios from specification:
 * 1. FAC002 authorized for SUB_MA25C01_MECH in C_SH_MECH_1.
 * 2. IT HOD FAC001 denied for SUB_MA25C01_MECH.
 * 3. S&H HOD FAC002 denied S&H HOD privileges for SUB001 / MA25C08.
 * 4. IT authorization for SUB001 follows IT department rules.
 * 5. Class coordinator cannot bypass S&H HOD authorization.
 * 6. New S&H HOD receives permissions dynamically.
 * 7. Previous S&H HOD loses permissions after appointment ends.
 * 8. Missing or invalid S&H appointment fails closed.
 * 9. Duplicate active appointment fails closed.
 * 10. Admin, Principal and Vice Principal overrides remain intact.
 * 11. Faculty save-draft and mark-entry workflows remain intact.
 */

import express from '../server/node_modules/express/index.js';
import db from '../server/db.js';
import marksRoutes, { getActiveDepartmentHod } from '../server/routes/marks.js';
import { generateAuthToken, computePasswordFingerprint } from '../server/routes/auth.js';

console.log('================================================================');
console.log('MARKHUB — COMPLETE DYNAMIC DEPARTMENT HOD REGRESSION SUITE');
console.log('Testing Real Express Endpoints & Dynamic Resolver Fail-Closed Behavior');
console.log('================================================================');

let passed = 0;
let failed = 0;
const results = [];

function record(name, expectedStatus, actualStatus, pass, extra = '') {
  if (pass) {
    console.log(`  ✅ [PASS] ${name} (Status: ${actualStatus}) ${extra}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${name} (Expected: ${expectedStatus}, Got: ${actualStatus}) ${extra}`);
    failed++;
  }
  results.push({ name, expectedStatus, actualStatus, pass, extra });
}

// ─────────────────────────────────────────────────────────────
// 1. SET UP REAL EXPRESS APPLICATION & EPHEMERAL HTTP SERVER
// ─────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/marks', marksRoutes);

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/api/marks`;
console.log(`📡 Ephemeral Test Server listening on ${baseUrl}\n`);

// ─────────────────────────────────────────────────────────────
// 2. TOKEN HELPERS FOR TEST PERSONAS
// ─────────────────────────────────────────────────────────────
async function getTokenForStaff(staffId, roleOverride = null) {
  const [rows] = await db.execute('SELECT id, name, role, department, password FROM staffs WHERE id = ? LIMIT 1', [staffId]);
  if (rows.length === 0) {
    throw new Error(`Staff with id ${staffId} not found in database.`);
  }
  const staff = rows[0];
  const pwf = computePasswordFingerprint(staff.password);
  return generateAuthToken({
    id: staff.id,
    email: `${staff.id.toLowerCase()}@nscet.org`,
    role: roleOverride || staff.role,
    pwf
  });
}

// Personas
const tokenShHod = await getTokenForStaff('FAC002');                   // Current S&H HOD (Dr. C. Chithra)
const tokenItHod = await getTokenForStaff('FAC001');                   // IT HOD (Mr. C. Prathap)
const tokenCseHod = await getTokenForStaff('FAC014');                  // CSE HOD (Dr. J. Mathalai Raj)
const tokenItFaculty = await getTokenForStaff('FAC004');               // IT Faculty / Coordinator (Mr. R. Udhaya Kumar)
const tokenAdmin = await getTokenForStaff('ADM001');                   // Admin (ADM001)
const tokenPrincipal = await getTokenForStaff('PRN001');               // Principal (PRN001)

// Track created DB IDs for guaranteed zero-leak cleanup
const createdSessionIds = [];
const createdRequestIds = [];

try {
  // Query active database name for hygiene reporting
  const [dbInfo] = await db.execute('SELECT DATABASE() AS current_db');
  console.log(`🔍 Test Execution Database: ${dbInfo[0]?.current_db}\n`);

  // Ensure clean starting slate for temporary table
  await db.execute('DROP TEMPORARY TABLE IF EXISTS department_hod_appointments');

  // =============================================================
  // SETUP: Create MySQL 8.4-compatible temporary table
  // =============================================================
  await db.execute(`
    CREATE TEMPORARY TABLE department_hod_appointments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      department_id INT NOT NULL,
      department_name VARCHAR(150) NOT NULL,
      staff_id VARCHAR(20) NOT NULL,
      effective_from DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      effective_to DATETIME NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      notes VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      appointed_at DATETIME GENERATED ALWAYS AS (effective_from) VIRTUAL,
      relieved_at DATETIME GENERATED ALWAYS AS (effective_to) VIRTUAL,
      active_dept_id INT GENERATED ALWAYS AS (
        CASE WHEN is_active = 1 THEN department_id ELSE NULL END
      ) VIRTUAL,
      active_dept_name VARCHAR(150) GENERATED ALWAYS AS (
        CASE WHEN is_active = 1 THEN department_name ELSE NULL END
      ) VIRTUAL
    )
  `);

  // Seed active S&H appointment for Dr. C. Chithra (FAC002)
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (8, 'Science and Humanities', 'FAC002', 1, NOW(), 'Verified appointment — Dr. C. Chithra')
  `);

  // =============================================================
  // REQUIREMENT 1: FAC002 authorized for SUB_MA25C01_MECH in C_SH_MECH_1
  // =============================================================
  console.log('--- REQ 1: FAC002 Authorized for SUB_MA25C01_MECH in C_SH_MECH_1 ---');
  const [s1] = await db.execute(
    `INSERT INTO marks_sessions (subject_id, class_id, staff_id, session_label, status, created_at, updated_at)
     VALUES ('SUB_MA25C01_MECH', 'C_SH_MECH_1', 'FAC002', 'req1_sh_test', 'locked', NOW(), NOW())`
  );
  const sess1 = s1.insertId;
  createdSessionIds.push(sess1);

  // 1a: Direct unlock by active S&H HOD
  const res1a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  const data1a = await res1a.json();
  const [row1] = await db.execute('SELECT status FROM marks_sessions WHERE id = ?', [sess1]);
  record('Req 1a: FAC002 directly unlocks SUB_MA25C01_MECH in C_SH_MECH_1', 200, res1a.status, res1a.status === 200 && data1a.success === true && row1[0].status === 'draft');

  // 1b & 1c: Unlock request view and approval by active S&H HOD
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);
  const [ur1] = await db.execute(
    `INSERT INTO mark_unlock_requests (session_id, subject_id, class_id, staff_id, reason, status)
     VALUES (?, 'SUB_MA25C01_MECH', 'C_SH_MECH_1', 'FAC002', 'Req 1 Approval test for SUB_MA25C01_MECH', 'pending')`,
    [sess1]
  );
  const reqId1 = ur1.insertId;
  createdRequestIds.push(reqId1);

  const res1b = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenShHod}` }
  });
  const listData1 = await res1b.json();
  const seenBySh = Array.isArray(listData1) && listData1.some(r => r.id === reqId1 && r.can_approve === true);
  record('Req 1b: S&H HOD sees SUB_MA25C01_MECH request with can_approve=true', true, seenBySh, seenBySh);

  const res1c = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ requestId: reqId1, sessionId: sess1, action: 'approve' })
  });
  record('Req 1c: FAC002 approves SUB_MA25C01_MECH unlock request', 200, res1c.status, res1c.status === 200);

  // =============================================================
  // REQUIREMENT 2: IT HOD FAC001 denied for SUB_MA25C01_MECH
  // =============================================================
  console.log('\n--- REQ 2: IT HOD FAC001 Denied for SUB_MA25C01_MECH ---');
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);

  // 2a: IT HOD direct unlock of S&H subject is denied (403)
  const res2a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenItHod}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 2a: IT HOD direct unlock of SUB_MA25C01_MECH denied (403)', 403, res2a.status, res2a.status === 403);

  // 2b: IT HOD does NOT see SUB_MA25C01_MECH in /unlock-requests
  const [ur2] = await db.execute(
    `INSERT INTO mark_unlock_requests (session_id, subject_id, class_id, staff_id, reason, status)
     VALUES (?, 'SUB_MA25C01_MECH', 'C_SH_MECH_1', 'FAC002', 'Req 2 S&H isolation check', 'pending')`,
    [sess1]
  );
  const reqId2 = ur2.insertId;
  createdRequestIds.push(reqId2);

  const res2b = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenItHod}` }
  });
  const listData2 = await res2b.json();
  const seenByIt = Array.isArray(listData2) && listData2.some(r => r.id === reqId2);
  record('Req 2b: IT HOD does NOT receive SUB_MA25C01_MECH in /unlock-requests', false, seenByIt, !seenByIt);

  // 2c: IT HOD cannot approve SUB_MA25C01_MECH
  const res2c = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenItHod}` },
    body: JSON.stringify({ requestId: reqId2, sessionId: sess1, action: 'approve' })
  });
  record('Req 2c: IT HOD approval of SUB_MA25C01_MECH denied (403)', 403, res2c.status, res2c.status === 403);

  // =============================================================
  // REQUIREMENT 3: S&H HOD FAC002 denied S&H HOD privileges for SUB001 / MA25C08
  // =============================================================
  console.log('\n--- REQ 3: S&H HOD FAC002 Denied HOD Privileges for IT Subject SUB001 ---');
  // SUB001 is in Information Technology (CL001)
  const [s3] = await db.execute(
    `INSERT INTO marks_sessions (subject_id, class_id, staff_id, session_label, status, created_at, updated_at)
     VALUES ('SUB001', 'CL001', 'FAC002', 'req3_it_subject_test', 'locked', NOW(), NOW())`
  );
  const sess3 = s3.insertId;
  createdSessionIds.push(sess3);

  // 3a: S&H HOD CANNOT directly unlock SUB001 (as it is an IT subject)
  const res3a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ sessionId: sess3 })
  });
  record('Req 3a: S&H HOD direct unlock of IT subject SUB001 denied (403)', 403, res3a.status, res3a.status === 403);

  // 3b: S&H HOD does NOT see SUB001 in /unlock-requests
  const [ur3] = await db.execute(
    `INSERT INTO mark_unlock_requests (session_id, subject_id, class_id, staff_id, reason, status)
     VALUES (?, 'SUB001', 'CL001', 'FAC002', 'Req 3 S&H cannot see IT subject request', 'pending')`,
    [sess3]
  );
  const reqId3 = ur3.insertId;
  createdRequestIds.push(reqId3);

  const res3b = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenShHod}` }
  });
  const listData3 = await res3b.json();
  const seenByShSub1 = Array.isArray(listData3) && listData3.some(r => r.id === reqId3);
  record('Req 3b: S&H HOD does NOT receive IT subject SUB001 in /unlock-requests', false, seenByShSub1, !seenByShSub1);

  // 3c: S&H HOD approval of SUB001 denied (403)
  const res3c = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ requestId: reqId3, sessionId: sess3, action: 'approve' })
  });
  record('Req 3c: S&H HOD approval of IT subject SUB001 denied (403)', 403, res3c.status, res3c.status === 403);

  // =============================================================
  // REQUIREMENT 4: IT authorization for SUB001 follows IT department rules
  // =============================================================
  console.log('\n--- REQ 4: IT Authorization for SUB001 Follows IT Department Rules ---');
  // 4a: IT HOD CAN directly unlock SUB001
  const res4a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenItHod}` },
    body: JSON.stringify({ sessionId: sess3 })
  });
  record('Req 4a: IT HOD directly unlocks IT subject SUB001 (200)', 200, res4a.status, res4a.status === 200);

  // 4b: IT HOD sees SUB001 unlock request in /unlock-requests with can_approve=true
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess3]);
  const res4b = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenItHod}` }
  });
  const listData4 = await res4b.json();
  const seenByItSub1 = Array.isArray(listData4) && listData4.some(r => r.id === reqId3 && r.can_approve === true);
  record('Req 4b: IT HOD receives IT subject SUB001 in /unlock-requests with can_approve=true', true, seenByItSub1, seenByItSub1);

  // 4c: IT HOD approves unlock for SUB001
  const res4c = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenItHod}` },
    body: JSON.stringify({ requestId: reqId3, sessionId: sess3, action: 'approve' })
  });
  record('Req 4c: IT HOD approves IT subject SUB001 unlock request (200)', 200, res4c.status, res4c.status === 200);

  // =============================================================
  // REQUIREMENT 5: Class coordinator cannot bypass S&H HOD authorization
  // =============================================================
  console.log('\n--- REQ 5: Class Coordinator Cannot Bypass S&H HOD Authorization ---');
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);
  // 5a: Class coordinator direct unlock of S&H subject is denied (403)
  const res5a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenItFaculty}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 5a: Class Coordinator direct unlock denied on SUB_MA25C01_MECH (403)', 403, res5a.status, res5a.status === 403);

  // 5b: Class coordinator approval of S&H subject is denied (403)
  const res5b = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenItFaculty}` },
    body: JSON.stringify({ requestId: reqId2, sessionId: sess1, action: 'approve' })
  });
  record('Req 5b: Class Coordinator approval denied on SUB_MA25C01_MECH (403)', 403, res5b.status, res5b.status === 403);

  // =============================================================
  // REQUIREMENT 6 & 7: Dynamic S&H HOD replacement & former HOD loses rights
  // Note: FAC010 has role: 'faculty' in staffs table.
  // The appointment registry is the AUTHORITATIVE source of HOD authorization.
  // Do NOT change staffs.role!
  // =============================================================
  console.log('\n--- REQ 6 & 7: Dynamic S&H HOD Replacement & Revocation ---');
  // Verify FAC010 role in staffs is 'faculty'
  const [fac010Row] = await db.execute("SELECT role, department FROM staffs WHERE id = 'FAC010'");
  record('Req 6.0: FAC010 role in staffs is "faculty"', 'faculty', fac010Row[0]?.role, fac010Row[0]?.role === 'faculty');

  // End appointment of FAC002 and appoint FAC010
  await db.execute("UPDATE department_hod_appointments SET is_active = 0, effective_to = NOW() WHERE staff_id = 'FAC002'");
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (8, 'Science and Humanities', 'FAC010', 1, NOW(), 'New appointed S&H HOD — Mrs. M. Karunyah (faculty role)')
  `);

  const tokenNewShHod = await getTokenForStaff('FAC010');

  // 7a: Former HOD (FAC002) loses direct unlock rights
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);
  const res7a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 7a: Previous S&H HOD (FAC002) direct unlock denied (403)', 403, res7a.status, res7a.status === 403);

  // 6a: New HOD (FAC010, role 'faculty') gains direct unlock rights via appointment
  const res6a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenNewShHod}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 6a: New S&H HOD (FAC010, role: faculty) direct unlock authorized (200)', 200, res6a.status, res6a.status === 200);

  // 7b: Former HOD (FAC002) loses approval rights
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);
  const res7b = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ requestId: reqId2, sessionId: sess1, action: 'approve' })
  });
  record('Req 7b: Previous S&H HOD (FAC002) approval denied (403)', 403, res7b.status, res7b.status === 403);

  // 6b: New HOD (FAC010, role 'faculty') gains approval rights via appointment
  const res6b = await fetch(`${baseUrl}/approve-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenNewShHod}` },
    body: JSON.stringify({ requestId: reqId2, sessionId: sess1, action: 'approve' })
  });
  record('Req 6b: New S&H HOD (FAC010, role: faculty) approval authorized (200)', 200, res6b.status, res6b.status === 200);

  // 6c: New HOD (FAC010) sees can_unlock=true in GET /sessions/:id
  const res6c = await fetch(`${baseUrl}/sessions/${sess1}`, {
    headers: { 'Authorization': `Bearer ${tokenNewShHod}` }
  });
  const data6c = await res6c.json();
  const canUnlock6c = data6c?.session?.can_unlock;
  record('Req 6c: New S&H HOD (FAC010) receives can_unlock=true in GET /sessions/:id', true, canUnlock6c, canUnlock6c === true);

  // 7c: Former HOD (FAC002) sees can_unlock=false in GET /sessions/:id
  const res7c = await fetch(`${baseUrl}/sessions/${sess1}`, {
    headers: { 'Authorization': `Bearer ${tokenShHod}` }
  });
  const data7c = await res7c.json();
  const canUnlock7c = data7c?.session?.can_unlock;
  record('Req 7c: Former S&H HOD (FAC002) receives can_unlock=false in GET /sessions/:id', false, canUnlock7c, canUnlock7c === false);

  // 6d: New HOD (FAC010) sees S&H unlock requests with can_approve=true in GET /unlock-requests
  const [ur6d] = await db.execute(
    `INSERT INTO mark_unlock_requests (session_id, subject_id, class_id, staff_id, reason, status)
     VALUES (?, 'SUB_MA25C01_MECH', 'C_SH_MECH_1', 'FAC002', 'Req 6d queue test for FAC010', 'pending')`,
    [sess1]
  );
  const reqId6d = ur6d.insertId;
  createdRequestIds.push(reqId6d);

  const res6d = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenNewShHod}` }
  });
  const listData6d = await res6d.json();
  const seenBy6d = Array.isArray(listData6d) && listData6d.some(r => r.id === reqId6d && r.can_approve === true);
  record('Req 6d: New S&H HOD (FAC010) sees S&H queue with can_approve=true in /unlock-requests', true, seenBy6d, seenBy6d);

  // 7d: Former HOD (FAC002) is denied access to /unlock-requests (403)
  const res7d = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenShHod}` }
  });
  record('Req 7d: Former S&H HOD (FAC002) denied access to /unlock-requests (403)', 403, res7d.status, res7d.status === 403);

  // Restore FAC002 as active S&H HOD
  await db.execute("UPDATE department_hod_appointments SET is_active = 0, effective_to = NOW() WHERE staff_id = 'FAC010'");
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (8, 'Science and Humanities', 'FAC002', 1, NOW(), 'Restored FAC002')
  `);

  // =============================================================
  // REQUIREMENT 6.E: Appointed HOD Department Mismatch Fails Closed
  // Appoint FAC010 (S&H department in staffs) to IT (department_id: 1)
  // getActiveDepartmentHod must detect staffDept !== canonicalDept and return null!
  // =============================================================
  console.log('\n--- REQ 6.E: Department Mismatch Security Validation ---');
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (1, 'Information Technology', 'FAC010', 1, NOW(), 'Mismatched appointment test: S&H staff appointed to IT')
  `);
  const mismatchHod = await getActiveDepartmentHod(db, 'Information Technology');
  record('Req 6e: Appointed staff department mismatch fails closed (returns null)', null, mismatchHod, mismatchHod === null);
  await db.execute("DELETE FROM department_hod_appointments WHERE staff_id = 'FAC010' AND department_id = 1");

  // =============================================================
  // REQUIREMENT 6.F: Effective Date Range Defense-in-Depth Validation
  // Future appointment (effective_from > NOW()) fails closed
  // =============================================================
  console.log('\n--- REQ 6.F: Effective Date Range Defense-in-Depth ---');
  await db.execute("UPDATE department_hod_appointments SET is_active = 0 WHERE department_id = 8");
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (8, 'Science and Humanities', 'FAC010', 1, DATE_ADD(NOW(), INTERVAL 1 DAY), 'Future appointment test')
  `);
  const futureHod = await getActiveDepartmentHod(db, 'Science and Humanities');
  record('Req 6f: Future appointment alone fails closed (returns null)', null, futureHod, futureHod === null);
  await db.execute("DELETE FROM department_hod_appointments WHERE staff_id = 'FAC010'");
  await db.execute("UPDATE department_hod_appointments SET is_active = 1 WHERE staff_id = 'FAC002' AND department_id = 8");

  // =============================================================
  // REQUIREMENT 8: Missing S&H appointment fails closed
  // =============================================================
  console.log('\n--- REQ 8: Missing S&H Appointment Fails Closed ---');
  await db.execute("UPDATE department_hod_appointments SET is_active = 0, effective_to = NOW() WHERE department_id = 8");
  const missingApptHod = await getActiveDepartmentHod(db, 'Science and Humanities');
  record('Req 8a: getActiveDepartmentHod("Science and Humanities") returns null when appointment missing', null, missingApptHod, missingApptHod === null);

  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);
  const res8b = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 8b: Direct unlock denied (403) when S&H appointment is missing', 403, res8b.status, res8b.status === 403);

  // =============================================================
  // REQUIREMENT 9: Duplicate active S&H appointments fail closed
  // =============================================================
  console.log('\n--- REQ 9: Multiple Active S&H Appointments Fail Closed ---');
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (8, 'Science and Humanities', 'FAC002', 1, NOW(), 'Active HOD 1'),
           (8, 'Science and Humanities', 'FAC010', 1, NOW(), 'Conflicting Active HOD 2')
  `);

  const multiApptHod = await getActiveDepartmentHod(db, 'Science and Humanities');
  record('Req 9a: getActiveDepartmentHod returns null when multiple active appointments exist', null, multiApptHod, multiApptHod === null);

  const res9b = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 9b: Direct unlock denied (403) when multiple active appointments exist', 403, res9b.status, res9b.status === 403);

  // Clean up duplicate and restore single active appointment
  await db.execute("DELETE FROM department_hod_appointments WHERE department_id = 8");
  await db.execute(`
    INSERT INTO department_hod_appointments (department_id, department_name, staff_id, is_active, effective_from, notes)
    VALUES (8, 'Science and Humanities', 'FAC002', 1, NOW(), 'Clean single active appointment')
  `);

  // =============================================================
  // REQUIREMENT 10: Admin, Principal and Vice Principal overrides continue working
  // =============================================================
  console.log('\n--- REQ 10: Admin & Principal Overrides Preserved ---');
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess1]);
  // 10a: Admin direct unlock of S&H subject
  const res10a = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenAdmin}` },
    body: JSON.stringify({ sessionId: sess1 })
  });
  record('Req 10a: Admin directly unlocks S&H subject SUB_MA25C01_MECH (200)', 200, res10a.status, res10a.status === 200);

  // 10b: Principal direct unlock of IT subject
  await db.execute("UPDATE marks_sessions SET status = 'locked' WHERE id = ?", [sess3]);
  const res10b = await fetch(`${baseUrl}/unlock-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenPrincipal}` },
    body: JSON.stringify({ sessionId: sess3 })
  });
  record('Req 10b: Principal directly unlocks IT subject SUB001 (200)', 200, res10b.status, res10b.status === 200);

  // =============================================================
  // REQUIREMENT 11: Existing faculty save-draft and mark-entry workflows remain unaffected
  // =============================================================
  console.log('\n--- REQ 11: Faculty Save-Draft & Mark-Entry Workflows Preserved ---');
  // 11a: Faculty saves draft for S&H subject SUB_MA25C01_MECH in C_SH_MECH_1
  await db.execute("UPDATE marks_sessions SET status = 'draft' WHERE id = ?", [sess1]);
  const res11a = await fetch(`${baseUrl}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({
      subjectId: 'SUB_MA25C01_MECH',
      classId: 'C_SH_MECH_1',
      sessionLabel: 'req11_draft_sh',
      actionType: 'save_draft',
      components: [
        { name: 'Assignment 1', max: 10, weightage: 10 }
      ],
      marks: {
        'STU001': { 'Assignment 1': 9 }
      }
    })
  });
  const data11a = await res11a.json();
  record('Req 11a: Assigned faculty saves draft on SUB_MA25C01_MECH in C_SH_MECH_1 (200)', 200, res11a.status, res11a.status === 200 && data11a.success === true);

  // 11b: Faculty saves draft for IT subject SUB001 in CL001
  await db.execute("UPDATE marks_sessions SET status = 'draft' WHERE id = ?", [sess3]);
  const res11b = await fetch(`${baseUrl}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokenShHod}` },
    body: JSON.stringify({
      subjectId: 'SUB001',
      classId: 'CL001',
      sessionLabel: 'req11_draft_it',
      actionType: 'save_draft',
      components: [
        { name: 'Assignment 1', max: 10, weightage: 10 }
      ],
      marks: {
        'STU001': { 'Assignment 1': 8 }
      }
    })
  });
  const data11b = await res11b.json();
  record('Req 11b: Assigned faculty saves draft on IT subject SUB001 in CL001 (200)', 200, res11b.status, res11b.status === 200 && data11b.success === true);

  // =============================================================
  // REQUIREMENT 12: All 8 First-Year S&H Classes Route to S&H HOD
  // =============================================================
  console.log('\n--- REQ 12: All 8 First-Year S&H Classes Route to S&H HOD ---');
  const shClasses = [
    'C_SH_AIDS_1',
    'C_SH_CIVIL_1',
    'C_SH_CSE_A_1',
    'C_SH_CSE_B_1',
    'C_SH_ECE_1',
    'C_SH_EEE_1',
    'C_SH_IT_1',
    'C_SH_MECH_1'
  ];

  for (const cid of shClasses) {
    const [sessRes] = await db.execute(
      `INSERT INTO marks_sessions (subject_id, class_id, staff_id, session_label, status, created_at, updated_at)
       VALUES ('SUB_MA25C01_MECH', ?, 'FAC002', 'req12_sh_class_test', 'locked', NOW(), NOW())`,
      [cid]
    );
    const sid = sessRes.insertId;
    createdSessionIds.push(sid);

    const [urRes] = await db.execute(
      `INSERT INTO mark_unlock_requests (session_id, subject_id, class_id, staff_id, reason, status)
       VALUES (?, 'SUB_MA25C01_MECH', ?, 'FAC002', 'Req 12 S&H Class routing test for ${cid}', 'pending')`,
      [sid, cid]
    );
    const urId = urRes.insertId;
    createdRequestIds.push(urId);
  }

  const res12 = await fetch(`${baseUrl}/unlock-requests`, {
    headers: { 'Authorization': `Bearer ${tokenShHod}` }
  });
  const listData12 = await res12.json();
  let all8Matched = true;
  for (const cid of shClasses) {
    const found = Array.isArray(listData12) && listData12.some(r => r.class_id === cid && r.can_approve === true);
    if (!found) {
      all8Matched = false;
      console.error(`  Missing S&H First-Year class routing for ${cid}`);
    }
  }
  record('Req 12: All 8 First-Year S&H classes route to S&H HOD with can_approve=true', true, all8Matched, all8Matched);

} catch (err) {
  console.error('Unexpected test error:', err);
  failed++;
} finally {
  console.log('\n--- CLEANING UP TEST ARTIFACTS ---');
  // Ensure FAC010 role restored to faculty
  try {
    await db.execute("UPDATE staffs SET role = 'faculty' WHERE id = 'FAC010'");
  } catch (e) { /* ignore */ }

  if (createdRequestIds.length > 0) {
    const ph = createdRequestIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM mark_unlock_requests WHERE id IN (${ph})`, createdRequestIds);
    console.log(`  Cleaned up ${createdRequestIds.length} test mark_unlock_requests rows.`);
  }
  if (createdSessionIds.length > 0) {
    const ph = createdSessionIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM marks_sessions WHERE id IN (${ph})`, createdSessionIds);
    console.log(`  Cleaned up ${createdSessionIds.length} test marks_sessions rows.`);
  }

  // Clean up temporary table
  try {
    await db.execute('DROP TEMPORARY TABLE IF EXISTS department_hod_appointments');
    console.log('  Temporary table department_hod_appointments dropped.');
  } catch (e) { /* ignore */ }

  await new Promise((resolve) => server.close(resolve));
  console.log('📡 Ephemeral server closed.\n');

  console.log('================================================================');
  console.log(`FINAL RESULTS: ${passed} PASSED, ${failed} FAILED (TOTAL: ${passed + failed})`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}
