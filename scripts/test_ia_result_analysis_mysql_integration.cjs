/**
 * test_ia_result_analysis_mysql_integration.cjs
 * Real MySQL Integration & Security Validation for feat/ia-result-analysis-hod-selection
 *
 * SAFETY & ISOLATION:
 * - Strictly enforces local MySQL hosts ONLY (localhost, 127.0.0.1, ::1) BEFORE connecting.
 * - Generates a unique per-run temporary database name (never drops pre-existing DBs).
 * - Drops the temporary database ONLY if this run successfully created it and its name matches
 *   the strict generated-name pattern.
 * - Uses DECIMAL(5,2) for session_attendance.internal_exam_mark matching database/seed.sql.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const GENERATED_DB_PATTERN = /^markhub_ia_test_\d+_\d+_[a-z0-9]{6}$/;

function assertLocalDbHost(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase();
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(`Unsafe DB_HOST '${rawHost}': MySQL integration test permits only localhost, 127.0.0.1, or ::1.`);
  }
  return host;
}

function generateUniqueTestDbName() {
  const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return `markhub_ia_test_${Date.now()}_${process.pid}_${rand}`;
}

function shouldDropTestDatabase({ createdTestDb, dbName }) {
  return Boolean(createdTestDb === true && typeof dbName === 'string' && GENERATED_DB_PATTERN.test(dbName));
}

require('../server/node_modules/dotenv').config({ path: path.join(__dirname, '../server/.env') });

const TEST_DB = generateUniqueTestDbName();
process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_mysql_integration_test_secret_32chars!';

const mysql = require('../server/node_modules/mysql2/promise');
const express = require('../server/node_modules/express');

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

function runSafetyGuardSelfTests() {
  // Host allowlist tests
  check(assertLocalDbHost('localhost') === 'localhost', 'Host guard allows localhost');
  check(assertLocalDbHost('127.0.0.1') === '127.0.0.1', 'Host guard allows 127.0.0.1');
  check(assertLocalDbHost('::1') === '::1', 'Host guard allows ::1');

  for (const badHost of ['45.195.159.59', 'prod.db.nscet.org', '10.0.0.5', '', null, undefined]) {
    let threw = false;
    try {
      assertLocalDbHost(badHost);
    } catch {
      threw = true;
    }
    check(threw, `Host guard rejects unsafe host: ${String(badHost)}`);
  }

  // Cleanup safety tests
  check(!shouldDropTestDatabase({ createdTestDb: false, dbName: TEST_DB }), 'Cleanup guard refuses drop if setup did not create DB');
  check(!shouldDropTestDatabase({ createdTestDb: true, dbName: 'markhub_db' }), 'Cleanup guard refuses drop for production DB name');
  check(!shouldDropTestDatabase({ createdTestDb: true, dbName: 'college_cms' }), 'Cleanup guard refuses drop for college_cms');
  check(!shouldDropTestDatabase({ createdTestDb: true, dbName: 'markhub_ia_result_analysis_test' }), 'Cleanup guard refuses drop for fixed DB name');
  check(shouldDropTestDatabase({ createdTestDb: true, dbName: TEST_DB }), 'Cleanup guard allows drop only for created unique test DB');
}

async function run() {
  console.log('\n🔒 Running Host & Cleanup Safety Guard Self-Tests\n');
  runSafetyGuardSelfTests();

  // Abort BEFORE connecting if DB_HOST is not strictly local
  const safeHost = assertLocalDbHost(process.env.DB_HOST || 'localhost');

  const adminConn = await mysql.createConnection({
    host: safeHost,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true
  });

  let createdTestDb = false;
  let server;
  let dbPool;

  try {
    console.log(`\n🗄️  Creating isolated unique MySQL test database: ${TEST_DB}\n`);
    await adminConn.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    createdTestDb = true;
    await adminConn.query(`USE \`${TEST_DB}\``);

    // 1. Create matching MarkHub core tables (session_attendance.internal_exam_mark = DECIMAL(5,2) per seed.sql)
    await adminConn.query(`
      CREATE TABLE staffs (
        id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        name varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
        role varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'faculty',
        email varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
        password varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT 'faculty123',
        department varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        is_active tinyint(1) DEFAULT 1,
        status varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT 'active',
        PRIMARY KEY (id),
        UNIQUE KEY uq_email (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE department_hod_appointments (
        id int NOT NULL AUTO_INCREMENT,
        staff_id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        department_name varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
        is_active tinyint(1) NOT NULL DEFAULT 1,
        status varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT 'active',
        appointed_at datetime DEFAULT CURRENT_TIMESTAMP,
        relieved_at datetime DEFAULT NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE academic_years (
        id int NOT NULL AUTO_INCREMENT,
        code varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
        is_current tinyint(1) NOT NULL DEFAULT 0,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE assessment_cycles (
        id int NOT NULL AUTO_INCREMENT,
        academic_year_id int NOT NULL,
        name varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
        cycle_type varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
        status varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
        marks_entry_deadline date DEFAULT NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE classes (
        id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        name varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
        department varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        semester int DEFAULT NULL,
        year_label varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        section varchar(5) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        academic_year varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        batch varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        class_coordinator varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        asst_coordinator varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE subjects (
        id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        code varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
        name varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
        acronym varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        type varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT 'Theory',
        department varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        semester int DEFAULT NULL,
        faculty_id varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        class_id varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        PRIMARY KEY (id),
        CONSTRAINT fk_sub_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE students (
        id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        name varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
        class_id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        PRIMARY KEY (id),
        CONSTRAINT fk_stu_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE marks_sessions (
        id int NOT NULL AUTO_INCREMENT,
        subject_id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        class_id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        staff_id varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        session_label varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
        status varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'draft',
        PRIMARY KEY (id),
        CONSTRAINT fk_ms_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
        CONSTRAINT fk_ms_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE session_attendance (
        session_id int NOT NULL,
        student_id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        hours_attended int DEFAULT 0,
        actual_taken_hours int DEFAULT 0,
        attendance_mark decimal(4,2) DEFAULT 0.00,
        internal_exam_mark decimal(5,2) DEFAULT NULL,
        lab_attendance int DEFAULT NULL,
        lab_mark decimal(6,2) DEFAULT NULL,
        PRIMARY KEY (session_id, student_id),
        CONSTRAINT fk_sa_session FOREIGN KEY (session_id) REFERENCES marks_sessions(id) ON DELETE CASCADE,
        CONSTRAINT fk_sa_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE assessment_components (
        id int NOT NULL AUTO_INCREMENT,
        session_id int NOT NULL,
        label varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
        max_marks decimal(6,2) NOT NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

      CREATE TABLE marks (
        id int NOT NULL AUTO_INCREMENT,
        session_id int NOT NULL,
        component_id int NOT NULL,
        student_id varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
        marks_obtained decimal(6,2) DEFAULT 0.00,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 2. Execute migration SQL
    const migrationSql = fs.readFileSync(
      path.join(__dirname, '../database/migrations/create_ia_result_analysis_selections.sql'),
      'utf8'
    );
    await adminConn.query(migrationSql);

    // 3. Verify schema, constraints, indexes, FKs in INFORMATION_SCHEMA
    const [tables] = await adminConn.query(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('ia_result_analysis_selection_headers', 'ia_result_analysis_selection_subjects')`,
      [TEST_DB]
    );
    check(tables.length === 2, 'Migration created both selection tables in MySQL');

    const [uniques] = await adminConn.query(
      `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = ? AND CONSTRAINT_TYPE = 'UNIQUE' AND TABLE_NAME LIKE 'ia_result_analysis_%'`,
      [TEST_DB]
    );
    check(
      uniques.some(u => u.CONSTRAINT_NAME === 'uq_ia_sel_header_scope') &&
      uniques.some(u => u.CONSTRAINT_NAME === 'uq_ia_sel_header_subject'),
      'Unique constraints uq_ia_sel_header_scope and uq_ia_sel_header_subject verified'
    );

    const [fks] = await adminConn.query(
      `SELECT CONSTRAINT_NAME, DELETE_RULE FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND CONSTRAINT_NAME IN ('fk_ia_sel_header_class', 'fk_ia_sel_subject_header', 'fk_ia_sel_subject_ref')`,
      [TEST_DB]
    );
    check(fks.length === 3 && fks.every(f => f.DELETE_RULE === 'CASCADE'), 'All 3 foreign keys exist with ON DELETE CASCADE');

    // 4. Seed synthetic MySQL records using real DECIMAL(5,2) representation (NULL = Not Entered, numeric = score)
    const { generateAuthToken, computePasswordFingerprint } = await import('../server/routes/auth.js');
    const PWD = 'MySqlTest#2026';
    const PWF = computePasswordFingerprint(PWD);

    await adminConn.query(
      `INSERT INTO staffs (id, name, role, email, password, department, is_active, status) VALUES
       ('PRIN_1', 'Principal User', 'principal', 'prin@test.local', ?, 'Principal Office', 1, 'active'),
       ('HOD_CSE', 'Dr. CSE HOD', 'hod', 'hodcse@test.local', ?, 'Computer Science and Engineering', 1, 'active'),
       ('HOD_SH', 'Dr. SH HOD', 'hod', 'hodsh@test.local', ?, 'Science and Humanities', 1, 'active'),
       ('FORMER_HOD', 'Former HOD', 'hod', 'former@test.local', ?, 'Computer Science and Engineering', 1, 'active'),
       ('FAC_CI', 'Class Incharge One', 'faculty', 'ci@test.local', ?, 'Computer Science and Engineering', 1, 'active')`,
      [PWD, PWD, PWD, PWD, PWD]
    );

    await adminConn.query(
      `INSERT INTO department_hod_appointments (staff_id, department_name, is_active, status, appointed_at, relieved_at) VALUES
       ('HOD_CSE', 'Computer Science and Engineering', 1, 'active', DATE_SUB(NOW(), INTERVAL 10 DAY), NULL),
       ('HOD_SH', 'Science and Humanities', 1, 'active', DATE_SUB(NOW(), INTERVAL 10 DAY), NULL),
       ('FORMER_HOD', 'Computer Science and Engineering', 0, 'ended', DATE_SUB(NOW(), INTERVAL 30 DAY), DATE_SUB(NOW(), INTERVAL 5 DAY))`
    );

    await adminConn.query(`INSERT INTO academic_years (id, code, is_current) VALUES (1, '2026-2027', 1), (2, '2025-2026', 0)`);
    await adminConn.query(`INSERT INTO assessment_cycles (academic_year_id, name, cycle_type, status) VALUES (1, 'IA1', 'ODD_INTERNAL_1', 'ACTIVE'), (1, 'IA2', 'ODD_INTERNAL_2', 'PLANNED')`);

    await adminConn.query(`
      INSERT INTO classes (id, name, department, semester, year_label, section, academic_year, batch, class_coordinator) VALUES
      ('CL_SH_1', 'I - B.E. (CSE-A)', 'Science and Humanities', 1, 'I', 'A', '2026-2027', '2026-2030', ''),
      ('CL_CSE_3', 'CSE - III Year', 'Computer Science and Engineering', 5, 'III', 'A', '2026-2027', '2024-2028', 'FAC_CI'),
      ('CL_ECE_2', 'ECE - II Year', 'Electronics and Communication Engineering', 3, 'II', 'A', '2026-2027', '2025-2029', ''),
      ('CL_CSE_3_B', 'CSE - III Year B', 'Computer Science and Engineering', 5, 'III', 'B', '2026-2027', '2024-2028', '')
    `);

    await adminConn.query(`
      INSERT INTO subjects (id, code, name, type, department, semester, class_id) VALUES
      ('SUB_CSE_T', 'CS3501', 'Theory Subject', 'Theory', 'Computer Science and Engineering', 5, 'CL_CSE_3'),
      ('SUB_CSE_TCL', 'CS3502', 'Integrated Lab Theory', 'Theory-cum-Lab', 'Computer Science and Engineering', 5, 'CL_CSE_3'),
      ('SUB_CSE_SD', 'SD3501', 'Skill Development', 'Theory', 'Computer Science and Engineering', 5, 'CL_CSE_3'),
      ('SUB_CAS_1', 'CS3599', 'Cascade Subject', 'Theory', 'Computer Science and Engineering', 5, 'CL_CSE_3_B')
    `);

    // 7 students in CL_CSE_3 covering DECIMAL(5,2) values:
    // ST1=75.00 (PASS), ST2=50.00 (PASS), ST3=49.99 (FAIL), ST4=0.00 (FAIL), ST5=NULL (NOT ENTERED), ST6=NULL (NOT ENTERED), ST7=missing row (NOT ENTERED)
    await adminConn.query(`
      INSERT INTO students (id, name, class_id) VALUES
      ('ST1','S1','CL_CSE_3'),('ST2','S2','CL_CSE_3'),('ST3','S3','CL_CSE_3'),
      ('ST4','S4','CL_CSE_3'),('ST5','S5','CL_CSE_3'),('ST6','S6','CL_CSE_3'),
      ('ST7','S7','CL_CSE_3')
    `);

    await adminConn.query(`
      INSERT INTO marks_sessions (id, subject_id, class_id, staff_id, session_label) VALUES
      (1, 'SUB_CSE_T', 'CL_CSE_3', 'FAC_CI', 'internal1'),
      (2, 'SUB_CSE_TCL', 'CL_CSE_3', 'FAC_CI', 'internal1'),
      (3, 'SUB_CSE_T', 'CL_CSE_3', 'FAC_CI', 'internal2')
    `);

    await adminConn.query(`
      INSERT INTO session_attendance (session_id, student_id, attendance_mark, internal_exam_mark, lab_mark) VALUES
      (1, 'ST1', 0.00, 75.00, 0.00),
      (1, 'ST2', 0.00, 50.00, 0.00),
      (1, 'ST3', 5.00, 49.99, 100.00),
      (1, 'ST4', 5.00, 0.00, 100.00),
      (1, 'ST5', 5.00, NULL, 100.00),
      (1, 'ST6', 5.00, NULL, 100.00),

      (2, 'ST1', 0.00, 80.00, 0.00),
      (2, 'ST2', 0.00, 60.00, 0.00),
      (2, 'ST3', 0.00, 55.00, 0.00),
      (2, 'ST4', 5.00, 20.00, 100.00),
      (2, 'ST5', 5.00, 40.00, 100.00),
      (2, 'ST6', 5.00, NULL, 100.00),

      (3, 'ST1', 0.00, 90.00, 0.00),
      (3, 'ST2', 0.00, 50.00, 0.00),
      (3, 'ST3', 5.00, 49.99, 100.00),
      (3, 'ST4', 5.00, 0.00, 100.00),
      (3, 'ST5', 5.00, NULL, 100.00),
      (3, 'ST6', 5.00, NULL, 100.00)
    `);
    await adminConn.query(`INSERT INTO assessment_components (id, session_id, label, max_marks) VALUES (1, 1, 'Assignment', 100.00)`);
    await adminConn.query(`INSERT INTO marks (session_id, component_id, student_id, marks_obtained) VALUES (1, 1, 'ST3', 100.00), (1, 1, 'ST4', 100.00)`);

    // 5. Boot real Express app against real MySQL pool pointed strictly at TEST_DB
    dbPool = (await import('../server/db.js')).default;
    const testPool = mysql.createPool({
      host: safeHost,
      port: Number(process.env.DB_PORT) || 3306,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: TEST_DB,
      waitForConnections: true,
      connectionLimit: 5
    });
    dbPool.execute = (...args) => testPool.execute(...args);
    dbPool.query = (...args) => testPool.query(...args);
    dbPool.getConnection = (...args) => testPool.getConnection(...args);
    const origEnd = dbPool.end.bind(dbPool);
    dbPool.end = async () => {
      await testPool.end();
      await origEnd();
    };
    const resultAnalysisRoutes = (await import('../server/routes/resultAnalysis.js')).default;

    const app = express();
    app.use(express.json());
    app.use('/api/result-analysis', resultAnalysisRoutes);

    server = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address();

    const prinTok = generateAuthToken({ id: 'PRIN_1', role: 'principal', department: 'Principal Office', pwf: PWF });
    const cseHodTok = generateAuthToken({ id: 'HOD_CSE', role: 'hod', department: 'Computer Science and Engineering', pwf: PWF });
    const shHodTok = generateAuthToken({ id: 'HOD_SH', role: 'hod', department: 'Science and Humanities', pwf: PWF });
    const formerTok = generateAuthToken({ id: 'FORMER_HOD', role: 'hod', department: 'Computer Science and Engineering', pwf: PWF });
    const ciTok = generateAuthToken({ id: 'FAC_CI', role: 'faculty', department: 'Computer Science and Engineering', pwf: PWF });

    // 6. Test saving, updating, cascade delete, and empty selection against real MySQL
    const cascadeSave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodTok, {
      classId: 'CL_CSE_3_B', academicYear: '2026-2027', semester: 5, selectedSubjectIds: ['SUB_CAS_1']
    });
    check(cascadeSave.status === 200, 'Saved selection on CL_CSE_3_B in MySQL');

    const [preHeaders] = await adminConn.query(`SELECT id FROM ia_result_analysis_selection_headers WHERE class_id = 'CL_CSE_3_B'`);
    await adminConn.query(`DELETE FROM classes WHERE id = 'CL_CSE_3_B'`);
    const [remHeaders] = await adminConn.query(`SELECT id FROM ia_result_analysis_selection_headers WHERE class_id = 'CL_CSE_3_B'`);
    check(preHeaders.length === 1 && remHeaders.length === 0, 'Deleting class cascades to ia_result_analysis_selection_headers & subjects');

    // Validation: invalid semester & invalid academicYear rejected with 400
    const badSem = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodTok, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 3, selectedSubjectIds: ['SUB_CSE_T']
    });
    check(badSem.status === 400, 'PUT /hod-selection rejects mismatched semester (400)');

    const badAy = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodTok, {
      classId: 'CL_CSE_3', academicYear: '1999-2000', semester: 5, selectedSubjectIds: ['SUB_CSE_T']
    });
    check(badAy.status === 400, 'PUT /hod-selection rejects unconfigured academicYear (400)');

    const emptySave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', shHodTok, {
      classId: 'CL_SH_1', academicYear: '2026-2027', semester: 1, selectedSubjectIds: []
    });
    check(emptySave.status === 200 && emptySave.body.selectionStatus === 'CONFIGURED', 'Empty selection saved to MySQL as CONFIGURED');

    const initSave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodTok, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: ['SUB_CSE_T']
    });
    const updateSave = await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', cseHodTok, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: ['SUB_CSE_T', 'SUB_CSE_TCL']
    });
    check(initSave.status === 200 && updateSave.status === 200 && updateSave.body.selectedSubjectCount === 2,
      'Saving & updating HOD selection persists cleanly in MySQL');

    // 7. Authorization checks against real MySQL
    check((await requestJson(port, 'PUT', '/api/result-analysis/hod-selection', formerTok, {
      classId: 'CL_CSE_3', academicYear: '2026-2027', semester: 5, selectedSubjectIds: []
    })).status === 403, 'Former HOD rejected (403) against real MySQL');
    check((await requestJson(port, 'GET', '/api/result-analysis/hod-summary?department=ECE', cseHodTok)).status === 403,
      'HOD cannot access another department (403) against real MySQL');
    check((await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary?classId=CL_ECE_2', ciTok)).status === 403,
      'Class Incharge cannot access another class (403) against real MySQL');

    // 8. Verify IA1 & IA2 numbers and Principal/HOD/CI consistency against real MySQL DECIMAL(5,2)
    const prinRes = await requestJson(port, 'GET', '/api/result-analysis/principal-summary', prinTok);
    const hodRes = await requestJson(port, 'GET', '/api/result-analysis/hod-summary', cseHodTok);
    const ciRes = await requestJson(port, 'GET', '/api/result-analysis/class-incharge-summary', ciTok);

    const pCse = prinRes.body.classWise.find(c => c.classId === 'CL_CSE_3');
    const hCse = hodRes.body.classWise.find(c => c.classId === 'CL_CSE_3');
    const cCse = ciRes.body.classWise.find(c => c.classId === 'CL_CSE_3');

    // IA1 expected across 2 subjects * 7 students = 14 records:
    // Session 1: Passed=2 (75,50), Failed=2 (49.99,0), NotEntered=3 (NULL, NULL, missing)
    // Session 2: Passed=3 (80,60,55), Failed=2 (20,40), NotEntered=2 (NULL, missing)
    // Total IA1: Passed=5, Failed=4, Appeared=9, Absent=0, NotEntered=5, SessionNotCreated=0 -> Pass%=55.56
    check(
      pCse.ia1.passed === 5 && pCse.ia1.failed === 4 && pCse.ia1.appeared === 9 &&
      pCse.ia1.absent === 0 && pCse.ia1.notEntered === 5 && pCse.ia1.sessionNotCreated === 0 &&
      pCse.ia1.passPercentage === 55.56,
      'MySQL DECIMAL(5,2) IA1 exact totals (5/4/9, Abs=0, NE=5, SNC=0, Pass%=55.56)'
    );

    // IA2 expected across same 2 subjects * 7 students = 14 records:
    // Session 3 (SUB_CSE_T): Passed=2 (90,50), Failed=2 (49.99,0), NotEntered=3 (NULL, NULL, missing)
    // SUB_CSE_TCL missing session: SessionNotCreated=7
    // Total IA2: Passed=2, Failed=2, Appeared=4, Absent=0, NotEntered=3, SessionNotCreated=7 -> Pass%=50
    check(
      pCse.ia2.passed === 2 && pCse.ia2.failed === 2 && pCse.ia2.appeared === 4 &&
      pCse.ia2.absent === 0 && pCse.ia2.notEntered === 3 && pCse.ia2.sessionNotCreated === 7 &&
      pCse.ia2.passPercentage === 50,
      'MySQL DECIMAL(5,2) IA2 exact totals (2/2/4, Abs=0, NE=3, SNC=7, Pass%=50)'
    );

    check(
      JSON.stringify(pCse.ia1) === JSON.stringify(hCse.ia1) &&
      JSON.stringify(pCse.ia1) === JSON.stringify(cCse.ia1) &&
      JSON.stringify(pCse.ia2) === JSON.stringify(hCse.ia2) &&
      JSON.stringify(pCse.ia2) === JSON.stringify(cCse.ia2),
      'Principal, HOD, and Class Incharge aggregates are 100% identical for CL_CSE_3'
    );

    console.log(`\nMySQL Integration Summary: ${passed} passed, ${failed} failed\n`);
  } finally {
    if (server) server.close();
    if (dbPool && typeof dbPool.end === 'function') {
      try { await dbPool.end(); } catch (_) { /* ignore */ }
    }
    if (shouldDropTestDatabase({ createdTestDb, dbName: TEST_DB })) {
      try {
        await adminConn.query(`DROP DATABASE \`${TEST_DB}\``);
        console.log(`🧹 Dropped isolated test database: ${TEST_DB}`);
      } catch (_) { /* ignore */ }
    }
    await adminConn.end();
  }

  process.exit(failed > 0 ? 1 : 0);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
