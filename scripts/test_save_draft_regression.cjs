/**
 * test_save_draft_regression.cjs
 * Comprehensive Regression Test Suite for MarkHub Save Draft & Freeze Workflows
 * 
 * Verifies across:
 * - UG Regulation 2025: Theory, Theory-cum-Lab, Practical
 * - PG Regulation 2025: Theory, Theory-cum-Lab, Practical
 * - UG Regulation 2021: Internal Test 1, Internal Test 2, Theory, Theory-cum-Lab, Practical / Lab
 * 
 * Key Assertions:
 * 1. Zero 'Unknown column exam_date' errors on Save Draft.
 * 2. In-memory / system_settings persistence of exam dates.
 * 3. Partial marks entry support (null marks deleted/omitted, entered marks upserted).
 * 4. Multiple saves update in-place without duplicating sessions or cascading foreign keys.
 * 5. Subject isolation: saving marks for Subject A leaves Subject B untouched.
 * 6. Reload accuracy: marks, attendance, and exam date faithfully reloaded.
 * 7. Distinction between Save Draft (status = 'draft') and Freeze Marks (status = 'locked').
 * 8. Zero destructive modifications on production database.
 */

const http = require('http');
const express = require('../server/node_modules/express');

// Supply in-memory AUTH_SECRET (>= 32 chars)
process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'markhub_test_auth_secret_minimum_32_characters_for_isolation_key!';

const dotenv = require('../server/node_modules/dotenv');
const origDotenvConfig = dotenv.config;
dotenv.config = () => ({ parsed: {} });

const mysql = require('../server/node_modules/mysql2/promise');
const origCreatePool = mysql.createPool;
mysql.createPool = () => {
  throw new Error('Live database pool disabled for isolated test execution');
};

const origConsoleError = console.error;
console.error = () => { };

// Import Express router and DB
const marksRoutes = require('../server/routes/marks.js').default || require('../server/routes/marks.js');
const db = require('../server/db.js').default || require('../server/db.js');
const { generateAuthToken, computePasswordFingerprint } = require('../server/routes/auth.js');

console.error = origConsoleError;
dotenv.config = origDotenvConfig;
mysql.createPool = origCreatePool;

let totalTests = 0;
let passedTests = 0;

function assert(condition, testName, details = '') {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ✗ [FAIL] ${testName} ${details ? '- ' + details : ''}`);
    throw new Error(`Assertion failed: ${testName} ${details}`);
  }
}

async function runAllTests() {
  console.log('================================================================');
  console.log('MARKHUB: COMPLETE SAVE DRAFT & FREEZE REGRESSION TEST SUITE');
  console.log('Schema: Production markhub_db Emulation (Zero exam_date column in marks_sessions)');
  console.log('================================================================\n');

  // In-Memory Database Emulation strictly mirroring markhub_db
  const state = {
    marks_sessions: [],
    assessment_components: [],
    marks: [],
    session_attendance: [],
    marks_audit_logs: [],
    marks_history: [],
    system_settings: [],
    notifications: [],
    mark_unlock_requests: [],
    subjects: [
      { id: 'SUB_UG25_THEORY', code: 'CS25101', name: 'Data Structures', type: 'Theory', int1_hours: 30, int2_hours: 30, lab_hours: 0, total_hours: 60, class_id: 'CL_UG25_CSE', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_UG25_TCL', code: 'CS25102', name: 'Object Oriented Programming', type: 'Theory-cum-Lab', int1_hours: 30, int2_hours: 30, lab_hours: 30, total_hours: 90, class_id: 'CL_UG25_CSE', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_UG25_PRAC', code: 'CS25103', name: 'Data Structures Laboratory', type: 'Practical', int1_hours: 0, int2_hours: 0, lab_hours: 60, total_hours: 60, class_id: 'CL_UG25_CSE', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_PG25_THEORY', code: 'ADCD', name: 'Advanced Digital System Design', type: 'Theory', int1_hours: 30, int2_hours: 30, lab_hours: 0, total_hours: 60, class_id: 'CL_1795140566', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_PG25_TCL', code: 'ME25201', name: 'Advanced Embedded Systems', type: 'Theory-cum-Lab', int1_hours: 30, int2_hours: 30, lab_hours: 30, total_hours: 90, class_id: 'CL_1795140566', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_PG25_PRAC', code: 'ME25202', name: 'Advanced Computing Lab', type: 'Practical', int1_hours: 0, int2_hours: 0, lab_hours: 60, total_hours: 60, class_id: 'CL_1795140566', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_UG21_THEORY', code: 'CS8401', name: 'Design and Analysis of Algorithms', type: 'Theory', int1_hours: 30, int2_hours: 30, lab_hours: 0, total_hours: 60, class_id: 'CL_CSE_III', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_UG21_TCL', code: 'CS8402', name: 'Microprocessors and Microcontrollers', type: 'Theory-cum-Lab', int1_hours: 30, int2_hours: 30, lab_hours: 30, total_hours: 90, class_id: 'CL_CSE_III', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_UG21_PRAC', code: 'CS8403', name: 'Microprocessors Laboratory', type: 'Practical', int1_hours: 0, int2_hours: 0, lab_hours: 60, total_hours: 60, class_id: 'CL_CSE_III', department: 'Computer Science and Engineering', faculty_id: 'FAC001' },
      { id: 'SUB_ISOLATION_B', code: 'EC8401', name: 'Signals and Systems', type: 'Theory', int1_hours: 30, int2_hours: 30, lab_hours: 0, total_hours: 60, class_id: 'CL_ECE_III', department: 'Electronics and Communication Engineering', faculty_id: 'FAC002' },
      { id: 'SUB_IT_DEPT', code: 'IT25101', name: 'Web Technology', type: 'Theory', int1_hours: 30, int2_hours: 30, lab_hours: 0, total_hours: 60, class_id: 'CL_CSE_III', department: 'Information Technology', faculty_id: 'FAC999' }
    ],
    classes: [
      { id: 'CL_UG25_CSE', name: 'BE CSE II', department: 'Computer Science and Engineering', year_label: 'II', semester: 3, class_coordinator: 'FAC001' },
      { id: 'CL_1795140566', name: 'ME I CSE', department: 'Computer Science and Engineering', year_label: 'I', semester: 1, class_coordinator: 'FAC001' },
      { id: 'CL_CSE_III', name: 'BE CSE III', department: 'Computer Science and Engineering', year_label: 'III', semester: 5, class_coordinator: 'FAC001' },
      { id: 'CL_ECE_III', name: 'BE ECE III', department: 'Electronics and Communication Engineering', year_label: 'III', semester: 5, class_coordinator: 'FAC002' }
    ],
    staffs: [
      { id: 'FAC001', name: 'Dr. Faculty One', role: 'faculty', department: 'Information Technology', password: 'validpass123' },
      { id: 'FAC002', name: 'Dr. Faculty Two', role: 'faculty', department: 'Electronics and Communication Engineering', password: 'validpass123' },
      { id: 'FAC071', name: 'Dr. Civil HOD', role: 'hod', department: 'Civil Engineering', password: 'validpass123' },
      { id: 'HOD_IT', name: 'Dr. IT HOD', role: 'hod', department: 'Information Technology', password: 'validpass123' },
      { id: 'ADM001', name: 'Admin Officer', role: 'admin', department: 'College Administration', password: 'admin123' }
    ],
    students: [
      { id: 'STU_001', s_no: 1, roll_no: '25CS001', name: 'Student Alpha', class_id: 'CL_UG25_CSE' },
      { id: 'STU_002', s_no: 2, roll_no: '25CS002', name: 'Student Beta', class_id: 'CL_UG25_CSE' },
      { id: 'STU_PG1', s_no: 1, roll_no: '25ME001', name: 'prathap', class_id: 'CL_1795140566' },
      { id: 'STU_21A', s_no: 1, roll_no: '21CS001', name: 'Student Gamma', class_id: 'CL_CSE_III' },
      { id: 'STU_21B', s_no: 2, roll_no: '21CS002', name: 'Student Delta', class_id: 'CL_CSE_III' },
      { id: 'STU_EC1', s_no: 1, roll_no: '21EC001', name: 'Student Epsilon', class_id: 'CL_ECE_III' }
    ]
  };

  let autoIncSessionId = 100;
  let autoIncCompId = 200;
  let autoIncMarkId = 500;
  let mockExamDateColExists = false;
  let mockFailSettingsInsert = false;
  let stateSnapshot = null;

  // Intercept execute queries
  const mockDbExecute = async (sql, params = []) => {
    // 0. INFORMATION_SCHEMA checks
    if (sql.includes('INFORMATION_SCHEMA.COLUMNS') && sql.includes("'marks_sessions'")) {
      const cols = [
        { COLUMN_NAME: 'id' },
        { COLUMN_NAME: 'subject_id' },
        { COLUMN_NAME: 'class_id' },
        { COLUMN_NAME: 'staff_id' },
        { COLUMN_NAME: 'session_label' },
        { COLUMN_NAME: 'total_max' },
        { COLUMN_NAME: 'total_hours' },
        { COLUMN_NAME: 'status' },
        { COLUMN_NAME: 'avg_score' },
        { COLUMN_NAME: 'student_count' },
        { COLUMN_NAME: 'remedial_action' },
        { COLUMN_NAME: 'created_at' },
        { COLUMN_NAME: 'updated_at' },
        { COLUMN_NAME: 'internal2_total_hours' }
      ];
      if (mockExamDateColExists) {
        cols.push({ COLUMN_NAME: 'exam_date' });
      }
      return [cols, []];
    }

    if (sql.includes('INFORMATION_SCHEMA.TABLES') && sql.includes("'assessment_cycles'")) {
      // In markhub_db, assessment_cycles does NOT exist
      return [[], []];
    }

    // 1. SELECT subjects
    if (sql.includes('FROM subjects')) {
      if (sql.includes('WHERE id = ? OR code = ?')) {
        const val = params[0];
        const match = state.subjects.find(s => s.id === val || s.code === val);
        return [match ? [match] : [], []];
      }
      if (sql.includes('WHERE s.id = ?')) {
        const val = params[params.length - 1];
        const match = state.subjects.find(s => s.id === val);
        return [match ? [match] : [], []];
      }
      if (sql.includes('WHERE id = ?')) {
        const match = state.subjects.find(s => s.id === params[0]);
        return [match ? [match] : [], []];
      }
    }

    // 2. SELECT marks_sessions WHERE subject_id = ? AND class_id = ? AND session_label = ?
    if (sql.includes('SELECT') && sql.includes('FROM marks_sessions') && sql.includes('WHERE subject_id = ? AND class_id = ? AND session_label = ?')) {
      const [subId, clsId, sLabel] = params;
      const found = state.marks_sessions
        .filter(s => s.subject_id === subId && s.class_id === clsId && s.session_label === sLabel)
        .sort((a, b) => b.id - a.id);
      return [found.map(s => ({ ...s })), []];
    }

    // 2b. SELECT ms.* FROM marks_sessions ms WHERE ms.id = ?
    if (sql.includes('FROM marks_sessions') && sql.includes('WHERE ms.id = ?')) {
      const sId = parseInt(params[0], 10);
      const match = state.marks_sessions.find(s => s.id === sId);
      if (match) {
        const sub = state.subjects.find(s => s.id === match.subject_id) || {};
        const cls = state.classes.find(c => c.id === match.class_id) || {};
        const st = state.staffs.find(s => s.id === match.staff_id) || {};
        return [[{
          ...match,
          subject: sub.name,
          code: sub.code,
          class_name: cls.name,
          staff_name: st.name,
          staff_designation: 'Assistant Professor',
          staff_department: st.department
        }], []];
      }
      return [[], []];
    }

    // 2c. SELECT id, status FROM marks_sessions WHERE id = ?
    if (sql.includes('FROM marks_sessions') && sql.includes('WHERE id = ?')) {
      const sId = parseInt(params[0], 10);
      const match = state.marks_sessions.find(s => s.id === sId);
      return [match ? [{ id: match.id, status: match.status }] : [], []];
    }

    // 2d. SELECT ms.id, ms.session_label ... FROM marks_sessions ms
    if (sql.includes('FROM marks_sessions ms')) {
      const rows = state.marks_sessions.map(s => {
        const sub = state.subjects.find(sub => sub.id === s.subject_id) || {};
        const cls = state.classes.find(c => c.id === s.class_id) || {};
        const st = state.staffs.find(staff => staff.id === s.staff_id) || {};
        return {
          id: s.id,
          session_label: s.session_label,
          exam_date: s.exam_date || null,
          total_max: s.total_max,
          status: s.status,
          avg_score: s.avg_score,
          student_count: s.student_count,
          created_at: s.created_at,
          subject_id: s.subject_id,
          class_id: s.class_id,
          subject: sub.name,
          subject_code: sub.code,
          acronym: sub.code,
          subject_department: sub.department,
          class_name: cls.name,
          class_department: cls.department,
          year_label: cls.year_label,
          semester: cls.semester,
          staff_name: st.name,
          staff_designation: 'Assistant Professor'
        };
      });
      return [rows, []];
    }

    // 3. UPDATE marks_sessions
    if (sql.includes('UPDATE marks_sessions')) {
      const sId = parseInt(params[params.length - 1], 10);
      const sess = state.marks_sessions.find(s => s.id === sId);
      if (sess) {
        const setPart = sql.substring(sql.indexOf('SET') + 3, sql.indexOf('WHERE'));
        const assignments = setPart.split(',').map(a => a.trim());
        let pIdx = 0;
        assignments.forEach(a => {
          if (a.includes('NOW()')) return;
          const col = a.split('=')[0].trim();
          sess[col] = params[pIdx++];
        });
        sess.updated_at = new Date();
      }
      return [{ affectedRows: sess ? 1 : 0 }, []];
    }

    // 4. INSERT INTO marks_sessions
    if (sql.includes('INSERT INTO marks_sessions')) {
      const colMatch = sql.match(/INSERT INTO marks_sessions\s*\(([^)]+)\)/i);
      const cols = colMatch ? colMatch[1].split(',').map(c => c.trim()) : [];
      const newSession = {
        id: ++autoIncSessionId,
        created_at: new Date(),
        updated_at: new Date()
      };
      cols.forEach((col, idx) => {
        newSession[col] = params[idx];
      });
      state.marks_sessions.push(newSession);
      return [{ insertId: newSession.id }, []];
    }

    // 5. system_settings
    if (sql.includes('SELECT') && sql.includes('FROM system_settings')) {
      if (sql.includes('setting_key IN')) {
        const matches = state.system_settings.filter(s => params.includes(s.setting_key));
        return [matches.map(m => ({ setting_key: m.setting_key, setting_value: m.setting_value })), []];
      }
      const key = params[0] || (sql.match(/setting_key = '([^']+)'/) ? sql.match(/setting_key = '([^']+)'/)[1] : null);
      const match = state.system_settings.find(s => s.setting_key === key);
      return [match ? [{ setting_key: match.setting_key, setting_value: match.setting_value }] : [], []];
    }

    if (sql.includes('INSERT INTO system_settings')) {
      if (mockFailSettingsInsert) {
        throw new Error('Simulated disk/network failure writing system_settings');
      }
      const key = params[0];
      const val = params[1];
      const existing = state.system_settings.find(s => s.setting_key === key);
      if (existing) {
        existing.setting_value = val;
      } else {
        state.system_settings.push({ setting_key: key, setting_value: val });
      }
      return [{ affectedRows: 1 }, []];
    }

    if (sql.includes('DELETE FROM system_settings')) {
      const key = params[0] || (sql.match(/setting_key = '([^']+)'/) ? sql.match(/setting_key = '([^']+)'/)[1] : null);
      const idx = state.system_settings.findIndex(s => s.setting_key === key);
      if (idx !== -1) state.system_settings.splice(idx, 1);
      return [{ affectedRows: idx !== -1 ? 1 : 0 }, []];
    }

    if (sql.includes('UPDATE system_settings')) {
      const key = params[1] || (sql.match(/setting_key = '([^']+)'/) ? sql.match(/setting_key = '([^']+)'/)[1] : null);
      const val = params[0];
      const match = state.system_settings.find(s => s.setting_key === key);
      if (match) match.setting_value = val;
      return [{ affectedRows: match ? 1 : 0 }, []];
    }

    // 6. assessment_components
    if (sql.includes('FROM assessment_components WHERE session_id = ?')) {
      const sId = parseInt(params[0], 10);
      const comps = state.assessment_components.filter(c => c.session_id === sId);
      return [comps.map(c => ({ ...c })), []];
    }

    if (sql.includes('UPDATE assessment_components')) {
      const compId = params[params.length - 1];
      const comp = state.assessment_components.find(c => c.id === compId);
      if (comp) {
        comp.type_id = params[0];
        comp.label = params[1];
        comp.conducted_max = params[2];
        comp.max_marks = params[3];
        comp.icon = params[4];
        comp.color = params[5];
        comp.sort_order = params[6];
      }
      return [{ affectedRows: 1 }, []];
    }

    if (sql.includes('INSERT INTO assessment_components')) {
      const newComp = {
        id: ++autoIncCompId,
        session_id: params[0],
        type_id: params[1],
        label: params[2],
        conducted_max: params[3],
        max_marks: params[4],
        icon: params[5],
        color: params[6],
        sort_order: params[7]
      };
      state.assessment_components.push(newComp);
      return [{ insertId: newComp.id }, []];
    }

    if (sql.includes('DELETE FROM assessment_components WHERE id = ?')) {
      const compId = params[0];
      const idx = state.assessment_components.findIndex(c => c.id === compId);
      if (idx !== -1) state.assessment_components.splice(idx, 1);
      return [{ affectedRows: 1 }, []];
    }

    // 7. marks
    if ((sql.includes('FROM marks') || sql.includes('FROM marks m')) && (sql.includes('session_id = ?') || sql.includes('m.session_id = ?'))) {
      const sId = parseInt(params[0], 10);
      const mList = state.marks.filter(m => m.session_id === sId);
      return [mList.map(m => {
        const st = state.students.find(s => s.id === m.student_id) || {};
        return {
          ...m,
          student_name: st.name,
          roll_no: st.roll_no,
          s_no: st.s_no
        };
      }), []];
    }

    if (sql.includes('INSERT INTO marks_audit_logs')) {
      state.marks_audit_logs.push(params);
      return [{ insertId: 1 }, []];
    }

    if (sql.includes('INSERT INTO marks_history')) {
      state.marks_history.push(params);
      return [{ insertId: 1 }, []];
    }

    if (/INSERT\s+INTO\s+marks\s*\(/i.test(sql)) {
      const [sId, cId, stId, marksObt] = params;
      const existing = state.marks.find(m => m.session_id === sId && m.component_id === cId && m.student_id === stId);
      if (existing) {
        existing.marks_obtained = marksObt;
      } else {
        state.marks.push({
          id: ++autoIncMarkId,
          session_id: sId,
          component_id: cId,
          student_id: stId,
          marks_obtained: marksObt
        });
      }
      return [{ affectedRows: 1 }, []];
    }

    if (sql.includes('DELETE FROM marks WHERE session_id = ? AND component_id = ? AND student_id = ?')) {
      const [sId, cId, stId] = params;
      const idx = state.marks.findIndex(m => m.session_id === sId && m.component_id === cId && m.student_id === stId);
      if (idx !== -1) state.marks.splice(idx, 1);
      return [{ affectedRows: 1 }, []];
    }

    // 8. session_attendance
    if (sql.includes('FROM session_attendance WHERE session_id = ?')) {
      const sId = parseInt(params[0], 10);
      const aList = state.session_attendance.filter(a => a.session_id === sId);
      return [aList.map(a => ({ ...a })), []];
    }

    if (sql.includes('INSERT INTO session_attendance')) {
      const [sId, stId, hrs, actualHrs, attMark, examMark, labAtt, labMark] = params;
      const existing = state.session_attendance.find(a => a.session_id === sId && a.student_id === stId);
      if (existing) {
        existing.hours_attended = hrs;
        existing.actual_taken_hours = actualHrs;
        existing.attendance_mark = attMark;
        existing.internal_exam_mark = examMark;
        existing.lab_attendance = labAtt;
        existing.lab_mark = labMark;
      } else {
        state.session_attendance.push({
          session_id: sId,
          student_id: stId,
          hours_attended: hrs,
          actual_taken_hours: actualHrs,
          attendance_mark: attMark,
          internal_exam_mark: examMark,
          lab_attendance: labAtt,
          lab_mark: labMark
        });
      }
      return [{ affectedRows: 1 }, []];
    }

    // 9. staffs, classes, students
    if (sql.includes('FROM staffs')) {
      if (sql.includes("role = 'hod'")) {
        const lowerParams = params.map(p => String(p || '').toLowerCase().replace(/%/g, ''));
        const st = state.staffs.find(s => s.role === 'hod' && s.department && lowerParams.some(lp => s.department.toLowerCase().includes(lp) || lp === s.department.toLowerCase()));
        return [st ? [{ ...st }] : [], []];
      }
      const val = params[0];
      const st = state.staffs.find(s => s.id === val || (s.email && s.email.toLowerCase() === String(val).toLowerCase()));
      return [st ? [{ ...st }] : [], []];
    }

    if (sql.includes('FROM classes WHERE id = ?')) {
      const cls = state.classes.find(c => c.id === params[0]);
      return [cls ? [cls] : [], []];
    }

    if (sql.includes('FROM students WHERE class_id = ?')) {
      const stList = state.students.filter(s => s.class_id === params[0]);
      return [stList.map(s => ({ ...s })), []];
    }

    // 10. notifications
    if (sql.includes('INSERT INTO notifications')) {
      state.notifications.push(params);
      return [{ insertId: 1 }, []];
    }

    return [[], []];
  };

  // Mock DB Connection proxy
  const mockConn = {
    execute: mockDbExecute,
    query: mockDbExecute,
    beginTransaction: async () => {
      stateSnapshot = JSON.parse(JSON.stringify(state));
    },
    commit: async () => {
      stateSnapshot = null;
    },
    rollback: async () => {
      if (stateSnapshot) {
        Object.keys(stateSnapshot).forEach(k => {
          state[k] = stateSnapshot[k];
        });
        stateSnapshot = null;
      }
    },
    release: () => { }
  };

  const origExecute = db.execute;
  const origQuery = db.query;
  const origGetConnection = db.getConnection;

  db.execute = mockDbExecute;
  db.query = mockDbExecute;
  db.getConnection = async () => mockConn;

  // Mount Express app
  const app = express();
  app.use(express.json());
  app.use('/api/marks', marksRoutes);

  let server;
  let port;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve();
    });
  });

  function apiPost(path, body, token) {
    return new Promise((resolve, reject) => {
      const dataStr = JSON.stringify(body);
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(dataStr),
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        }
      }, (res) => {
        let respBody = '';
        res.on('data', chunk => respBody += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(respBody) });
          } catch {
            resolve({ status: res.statusCode, body: respBody });
          }
        });
      });
      req.on('error', reject);
      req.write(dataStr);
      req.end();
    });
  }

  function apiGet(path, token) {
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: {
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        }
      }, (res) => {
        let respBody = '';
        res.on('data', chunk => respBody += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(respBody) });
          } catch {
            resolve({ status: res.statusCode, body: respBody });
          }
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  try {
    const pwf = computePasswordFingerprint('validpass123');
    const tokenFaculty = generateAuthToken({ id: 'FAC001', role: 'faculty', pwf });

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 1: PG REGULATION 2025 MODULES
    // ─────────────────────────────────────────────────────────────
    console.log('[SECTION 1] PG Regulation 2025 Save Draft & Exam Date Verification');

    // 1A. PG Theory: Save Draft with exam_date
    const pgTheoryPayload = {
      subjectId: 'SUB_PG25_THEORY',
      classId: 'CL_1795140566',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-11-20',
      totalHours: 30,
      remedialAction: 'PG remedial action plan',
      components: [
        { typeId: 'test', label: 'Test 1', maxMarks: 25, conductedMax: 100 },
        { typeId: 'assignment', label: 'Assignment 1', maxMarks: 15, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_PG1', componentIndex: 0, marksObtained: 85 },
        { studentId: 'STU_PG1', componentIndex: 1, marksObtained: 90 }
      ],
      attendance: [
        { studentId: 'STU_PG1', hoursAttended: 28, actualTakenHours: 28, attendanceMark: 3 }
      ],
      actionType: 'draft'
    };

    const res1 = await apiPost('/api/marks/submit', pgTheoryPayload, tokenFaculty);
    assert(res1.status === 200, 'PG 2025 Theory: Save Draft succeeded with HTTP 200 (No exam_date SQL error)');
    assert(res1.body.success === true, 'PG 2025 Theory: Backend confirmed save');
    assert(res1.body.sessionId !== undefined, 'PG 2025 Theory: Returned valid sessionId');
    assert(res1.body.examDate === '2026-11-20', 'PG 2025 Theory: Returned correct examDate');

    // Verify session details reload
    const res1Detail = await apiGet(`/api/marks/sessions/${res1.body.sessionId}`, tokenFaculty);
    assert(res1Detail.status === 200, 'PG 2025 Theory: Reload session detail succeeded with HTTP 200');
    assert(res1Detail.body.session?.status === 'draft', 'PG 2025 Theory: Reloaded session status is "draft"');
    assert(res1Detail.body.session?.exam_date === '2026-11-20', 'PG 2025 Theory: Reloaded session has correct exam_date from system_settings');
    assert(res1Detail.body.marks?.length === 2, 'PG 2025 Theory: Reloaded all 2 component marks');

    // 1B. PG Theory-cum-Lab: Save Draft
    const pgTclPayload = {
      subjectId: 'SUB_PG25_TCL',
      classId: 'CL_1795140566',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-11-21',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Test 1', maxMarks: 25, conductedMax: 100 },
        { typeId: 'practical', label: 'Lab Exercise 1', maxMarks: 25, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_PG1', componentIndex: 0, marksObtained: 78 }
      ],
      attendance: [
        { studentId: 'STU_PG1', hoursAttended: 30, actualTakenHours: 30, attendanceMark: 5 }
      ],
      actionType: 'draft'
    };

    const res2 = await apiPost('/api/marks/submit', pgTclPayload, tokenFaculty);
    assert(res2.status === 200, 'PG 2025 Theory-cum-Lab: Save Draft succeeded with HTTP 200');
    assert(res2.body.examDate === '2026-11-21', 'PG 2025 Theory-cum-Lab: Correct examDate returned');

    // 1C. PG Practical: Save Draft
    const pgPracPayload = {
      subjectId: 'SUB_PG25_PRAC',
      classId: 'CL_1795140566',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-11-22',
      totalHours: 60,
      components: [
        { typeId: 'practical', label: 'Model Practical', maxMarks: 60, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_PG1', componentIndex: 0, marksObtained: 92 }
      ],
      attendance: [
        { studentId: 'STU_PG1', hoursAttended: 58, actualTakenHours: 58, labAttendance: 58, labMark: 92, attendanceMark: 5 }
      ],
      actionType: 'draft'
    };

    const res3 = await apiPost('/api/marks/submit', pgPracPayload, tokenFaculty);
    assert(res3.status === 200, 'PG 2025 Practical: Save Draft succeeded with HTTP 200');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 2: UG REGULATION 2025 MODULES
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 2] UG Regulation 2025 Save Draft Verification');

    // 2A. UG Theory: Partial marks save (Student Alpha marked, Student Beta omitted)
    const ugTheoryPayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-11-25',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Unit Test 1', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_001', componentIndex: 0, marksObtained: 88 },
        { studentId: 'STU_002', componentIndex: 0, marksObtained: null } // Partial: not entered
      ],
      attendance: [
        { studentId: 'STU_001', hoursAttended: 29, attendanceMark: 5 },
        { studentId: 'STU_002', hoursAttended: 24, attendanceMark: 1 }
      ],
      actionType: 'draft'
    };

    const res4 = await apiPost('/api/marks/submit', ugTheoryPayload, tokenFaculty);
    assert(res4.status === 200, 'UG 2025 Theory: Partial marks Save Draft succeeded with HTTP 200');
    const res4Detail = await apiGet(`/api/marks/sessions/${res4.body.sessionId}`, tokenFaculty);
    assert(res4Detail.body.marks.length === 1, 'UG 2025 Theory: Only Student Alpha marked, Student Beta safely omitted');
    assert(res4Detail.body.marks[0].student_id === 'STU_001', 'UG 2025 Theory: Preserves entered mark for Student Alpha');

    // 2B. UG Theory-cum-Lab: Save Draft
    const ugTclPayload = {
      subjectId: 'SUB_UG25_TCL',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-11-26',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Theory Test', maxMarks: 40, conductedMax: 100 },
        { typeId: 'practical', label: 'Lab Assessment', maxMarks: 30, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_001', componentIndex: 0, marksObtained: 75 },
        { studentId: 'STU_001', componentIndex: 1, marksObtained: 80 }
      ],
      attendance: [
        { studentId: 'STU_001', hoursAttended: 30, attendanceMark: 5 }
      ],
      actionType: 'draft'
    };

    const res5 = await apiPost('/api/marks/submit', ugTclPayload, tokenFaculty);
    assert(res5.status === 200, 'UG 2025 Theory-cum-Lab: Save Draft succeeded with HTTP 200');

    // 2C. UG Practical: Save Draft
    const ugPracPayload = {
      subjectId: 'SUB_UG25_PRAC',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-11-27',
      totalHours: 60,
      components: [
        { typeId: 'practical', label: 'Lab Test 1', maxMarks: 75, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_001', componentIndex: 0, marksObtained: 85 }
      ],
      attendance: [
        { studentId: 'STU_001', hoursAttended: 60, attendanceMark: 5 }
      ],
      actionType: 'draft'
    };

    const res6 = await apiPost('/api/marks/submit', ugPracPayload, tokenFaculty);
    assert(res6.status === 200, 'UG 2025 Practical: Save Draft succeeded with HTTP 200');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 3: UG REGULATION 2021 MODULES
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 3] UG Regulation 2021 (Internal 1, Internal 2, Theory, TCL, Practical)');

    // 3A. UG 2021 Internal 1: Theory
    const ug21Int1Payload = {
      subjectId: 'SUB_UG21_THEORY',
      classId: 'CL_CSE_III',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-10-15',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Internal Test 1', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_21A', componentIndex: 0, marksObtained: 72 },
        { studentId: 'STU_21B', componentIndex: 0, marksObtained: 64 }
      ],
      attendance: [
        { studentId: 'STU_21A', hoursAttended: 28, actualTakenHours: 28, internalExamMark: 72 },
        { studentId: 'STU_21B', hoursAttended: 26, actualTakenHours: 26, internalExamMark: 64 }
      ],
      actionType: 'draft'
    };

    const res7 = await apiPost('/api/marks/submit', ug21Int1Payload, tokenFaculty);
    assert(res7.status === 200, 'UG 2021 Internal 1 Theory: Save Draft succeeded with HTTP 200');
    assert(res7.body.examDate === '2026-10-15', 'UG 2021 Internal 1: Preserves examDate');

    // 3B. UG 2021 Internal 2: Theory (Cumulative attendance tracking)
    const ug21Int2Payload = {
      subjectId: 'SUB_UG21_THEORY',
      classId: 'CL_CSE_III',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      examDate: '2026-11-18',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Internal Test 2', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_21A', componentIndex: 0, marksObtained: 84 },
        { studentId: 'STU_21B', componentIndex: 0, marksObtained: 76 }
      ],
      attendance: [
        { studentId: 'STU_21A', hoursAttended: 30, actualTakenHours: 30, int1AttendanceHours: 28, internalExamMark: 84 },
        { studentId: 'STU_21B', hoursAttended: 28, actualTakenHours: 28, int1AttendanceHours: 26, internalExamMark: 76 }
      ],
      actionType: 'draft'
    };

    const res8 = await apiPost('/api/marks/submit', ug21Int2Payload, tokenFaculty);
    assert(res8.status === 200, 'UG 2021 Internal 2 Theory: Save Draft succeeded with HTTP 200');

    // 3C. UG 2021 Theory-cum-Lab
    const ug21TclPayload = {
      subjectId: 'SUB_UG21_TCL',
      classId: 'CL_CSE_III',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-10-16',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Written Test', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_21A', componentIndex: 0, marksObtained: 80 }
      ],
      attendance: [
        { studentId: 'STU_21A', hoursAttended: 29, labAttendance: 28, labMark: 85, internalExamMark: 80 }
      ],
      actionType: 'draft'
    };

    const res9 = await apiPost('/api/marks/submit', ug21TclPayload, tokenFaculty);
    assert(res9.status === 200, 'UG 2021 Theory-cum-Lab: Save Draft succeeded with HTTP 200');

    // 3D. UG 2021 Practical / Lab
    const ug21PracPayload = {
      subjectId: 'SUB_UG21_PRAC',
      classId: 'CL_CSE_III',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      examDate: '2026-10-17',
      totalHours: 60,
      components: [
        { typeId: 'practical', label: 'Continuous Practical', maxMarks: 75, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_21A', componentIndex: 0, marksObtained: 95 }
      ],
      attendance: [
        { studentId: 'STU_21A', hoursAttended: 60, labAttendance: 60, labMark: 95, internalExamMark: 95 }
      ],
      actionType: 'draft'
    };

    const res10 = await apiPost('/api/marks/submit', ug21PracPayload, tokenFaculty);
    assert(res10.status === 200, 'UG 2021 Practical: Save Draft succeeded with HTTP 200');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 4: MULTIPLE REPEATED SAVES (IN-PLACE STABILITY)
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 4] Multiple Repeated Saves & Idempotency');
    const existingSessionCount = state.marks_sessions.length;

    // Resave PG Theory multiple times with incremental updates
    const initialSessionId = res1.body.sessionId;
    const pgResave1 = await apiPost('/api/marks/submit', {
      ...pgTheoryPayload,
      marks: [
        { studentId: 'STU_PG1', componentIndex: 0, marksObtained: 88 },
        { studentId: 'STU_PG1', componentIndex: 1, marksObtained: 95 }
      ]
    }, tokenFaculty);
    assert(pgResave1.body.sessionId === initialSessionId, 'Multiple Saves: Session ID remains identical (no duplicate rows created)');
    assert(state.marks_sessions.length === existingSessionCount, 'Multiple Saves: Total session count remains constant');

    const pgResave2 = await apiPost('/api/marks/submit', {
      ...pgTheoryPayload,
      examDate: '2026-11-23' // Update exam date
    }, tokenFaculty);
    assert(pgResave2.body.sessionId === initialSessionId, 'Multiple Saves: Third save reuses session ID');
    assert(pgResave2.body.examDate === '2026-11-23', 'Multiple Saves: Updated examDate returned');

    // Verify session reload has updated date
    const res1ReloadUpdated = await apiGet(`/api/marks/sessions/${initialSessionId}`, tokenFaculty);
    assert(res1ReloadUpdated.body.session?.exam_date === '2026-11-23', 'Multiple Saves: Updated exam date reloaded correctly');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 5: SUBJECT ISOLATION
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 5] Subject Isolation (Zero Cross-Subject Contamination)');
    // Save marks for Subject B (ECE Signals & Systems)
    const tokenFaculty2 = generateAuthToken({ id: 'FAC002', role: 'faculty', pwf });
    const subBPayload = {
      subjectId: 'SUB_ISOLATION_B',
      classId: 'CL_ECE_III',
      staffId: 'FAC002',
      sessionLabel: 'internal1',
      examDate: '2026-10-20',
      totalHours: 30,
      components: [
        { typeId: 'test', label: 'Signals Test', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_EC1', componentIndex: 0, marksObtained: 99 }
      ],
      attendance: [
        { studentId: 'STU_EC1', hoursAttended: 30, attendanceMark: 5 }
      ],
      actionType: 'draft'
    };

    const resB = await apiPost('/api/marks/submit', subBPayload, tokenFaculty2);
    assert(resB.status === 200, 'Subject B: Save Draft succeeded with HTTP 200');

    // Verify Subject A (PG Theory) remains completely untouched
    const res1Check = await apiGet(`/api/marks/sessions/${initialSessionId}`, tokenFaculty);
    assert(res1Check.body.session?.subject_id === 'SUB_PG25_THEORY', 'Subject Isolation: Subject A session subject_id preserved');
    assert(res1Check.body.session?.exam_date === '2026-11-23', 'Subject Isolation: Subject A exam_date preserved');
    assert(res1Check.body.marks[0].student_id === 'STU_PG1', 'Subject Isolation: Subject A student marks preserved');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 6: FREEZE MARKS DISTINCTION
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 6] Freeze Marks vs Save Draft Distinction');

    // 6A. Freeze Subject B
    const freezePayload = {
      ...subBPayload,
      actionType: 'frozen'
    };
    const resFreeze = await apiPost('/api/marks/submit', freezePayload, tokenFaculty2);
    assert(resFreeze.status === 200, 'Freeze Marks: Request succeeded with HTTP 200');

    // 6B. Verify session is locked
    const resFreezeDetail = await apiGet(`/api/marks/sessions/${resB.body.sessionId}`, tokenFaculty2);
    assert(resFreezeDetail.body.session?.status === 'locked', 'Freeze Marks: Session status is "locked"');

    // 6C. Attempting to save new marks on frozen session without unlock is rejected
    const blockedSave = await apiPost('/api/marks/submit', {
      ...subBPayload,
      actionType: 'draft'
    }, tokenFaculty2);
    assert(blockedSave.status === 403, 'Freeze Marks: Unauthorized modifications on frozen session rejected with HTTP 403 Forbidden');
    assert(blockedSave.body?.error && blockedSave.body.error.includes('locked and frozen'), 'Freeze Marks: Returns proper lock protection message');

    // 6D. Verify Save Draft session (Subject A) remains 'draft' and editable
    const editableDraftSave = await apiPost('/api/marks/submit', {
      ...pgTheoryPayload,
      examDate: '2026-11-23',
      actionType: 'draft'
    }, tokenFaculty);
    assert(editableDraftSave.status === 200, 'Save Draft: Draft session remains editable without locks');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 7: SESSIONS LISTING EXAM DATE ENRICHMENT
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 7] Sessions Listing Exam Date Enrichment');
    const allSessionsRes = await apiGet('/api/marks/sessions', tokenFaculty);
    assert(allSessionsRes.status === 200, 'Sessions List: GET /api/marks/sessions succeeded with HTTP 200');
    assert(Array.isArray(allSessionsRes.body) && allSessionsRes.body.length > 0, 'Sessions List: Returned array of sessions');
    const pgSessInList = allSessionsRes.body.find(s => s.id === initialSessionId);
    assert(pgSessInList !== undefined, 'Sessions List: Contains saved PG session');
    assert(pgSessInList.exam_date === '2026-11-23', 'Sessions List: Exam date enriched from system_settings');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 8: DRAFT VARIANTS, NOTIFICATIONS & AUTH SAFETY
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 8] Draft Variants, Notifications & Auth Safety');
    const notifCountBeforeDrafts = state.notifications.length;

    // 8A. Save Draft: Marks only (no attendance, no exam date)
    const marksOnlyPayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      components: [
        { typeId: 'quiz', label: 'Surprise Quiz', conductedMax: 10, maxMarks: 10 }
      ],
      marks: [
        { studentId: 'STU_001', componentIndex: 0, marksObtained: 9 },
        { studentId: 'STU_002', componentIndex: 0, marksObtained: 8 }
      ],
      actionType: 'draft'
    };
    const resMarksOnly = await apiPost('/api/marks/submit', marksOnlyPayload, tokenFaculty);
    assert(resMarksOnly.status === 200, 'Draft Variant: Marks-only save succeeded with HTTP 200');
    assert(resMarksOnly.body.sessionId !== undefined, 'Draft Variant: Session created for marks-only save');

    // 8B. Save Draft: Attendance only (updating attendance on existing session)
    const attOnlyPayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      components: [
        { typeId: 'quiz', label: 'Surprise Quiz', conductedMax: 10, maxMarks: 10 }
      ],
      attendance: [
        { studentId: 'STU_001', hoursAttended: 28, attendanceMark: 5 },
        { studentId: 'STU_002', hoursAttended: 25, attendanceMark: 4 }
      ],
      actionType: 'draft'
    };
    const resAttOnly = await apiPost('/api/marks/submit', attOnlyPayload, tokenFaculty);
    assert(resAttOnly.status === 200, 'Draft Variant: Attendance-only save succeeded with HTTP 200');
    assert(resAttOnly.body.sessionId === resMarksOnly.body.sessionId, 'Draft Variant: Reused same session ID for attendance update');

    // Verify attendance reloaded correctly
    const resAttReload = await apiGet(`/api/marks/sessions/${resMarksOnly.body.sessionId}`, tokenFaculty);
    assert(Object.keys(resAttReload.body.attendance || {}).length === 2, 'Draft Variant: Reloaded 2 attendance records');
    assert(resAttReload.body.attendance['STU_001'] === 28, 'Draft Variant: Correct hours attended persisted');

    // 8C. Save Draft: Exam date only
    const dateOnlyPayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      examDate: '2026-12-05',
      components: [
        { typeId: 'quiz', label: 'Surprise Quiz', conductedMax: 10, maxMarks: 10 }
      ],
      actionType: 'draft'
    };
    const resDateOnly = await apiPost('/api/marks/submit', dateOnlyPayload, tokenFaculty);
    assert(resDateOnly.status === 200, 'Draft Variant: Exam-date-only save succeeded with HTTP 200');
    assert(resDateOnly.body.examDate === '2026-12-05', 'Draft Variant: Updated examDate returned');

    // Verify reloaded exam date
    const resDateReload = await apiGet(`/api/marks/sessions/${resMarksOnly.body.sessionId}`, tokenFaculty);
    assert(resDateReload.body.session?.exam_date === '2026-12-05', 'Draft Variant: Reloaded updated exam date');

    // 8D. Save Draft: Date preservation when omitted from payload (examDate === undefined)
    const omittedDatePayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      // examDate omitted
      components: [
        { typeId: 'quiz', label: 'Surprise Quiz', conductedMax: 10, maxMarks: 10 }
      ],
      actionType: 'draft'
    };
    const resOmittedDate = await apiPost('/api/marks/submit', omittedDatePayload, tokenFaculty);
    assert(resOmittedDate.status === 200, 'Draft Variant: Date omitted save succeeded with HTTP 200');
    assert(resOmittedDate.body.examDate === '2026-12-05', 'Draft Variant: Preserved existing examDate when omitted');

    const resOmittedReload = await apiGet(`/api/marks/sessions/${resMarksOnly.body.sessionId}`, tokenFaculty);
    assert(resOmittedReload.body.session?.exam_date === '2026-12-05', 'Draft Variant: Reloaded preserved exam date');

    // 8E. Save Draft: Explicit date clearing (examDate: null or empty string)
    const clearedDatePayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      examDate: null, // explicitly cleared
      components: [
        { typeId: 'quiz', label: 'Surprise Quiz', conductedMax: 10, maxMarks: 10 }
      ],
      actionType: 'draft'
    };
    const resClearedDate = await apiPost('/api/marks/submit', clearedDatePayload, tokenFaculty);
    assert(resClearedDate.status === 200, 'Draft Variant: Explicit date clear save succeeded with HTTP 200');
    assert(resClearedDate.body.examDate === null, 'Draft Variant: Response returns null for cleared date');

    const resClearedReload = await apiGet(`/api/marks/sessions/${resMarksOnly.body.sessionId}`, tokenFaculty);
    assert(resClearedReload.body.session?.exam_date === null, 'Draft Variant: Reloaded session has null exam date');
    const staleSettingKey = state.system_settings.find(s => s.setting_key === `exam_date_${resMarksOnly.body.sessionId}`);
    assert(!staleSettingKey, 'Draft Variant: Stale exam_date_<sessionId> key removed from system_settings');

    // 8F. Zero Notifications for Save Draft actions
    const notifCountAfterDrafts = state.notifications.length;
    assert(notifCountAfterDrafts === notifCountBeforeDrafts, 'Draft Safety: Exactly zero notifications dispatched during draft saves');

    // 8G. Payload Safety: Missing required fields rejected
    const missingFieldsPayload = {
      subjectId: 'SUB_UG25_THEORY',
      // classId omitted
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      components: [{ typeId: 'quiz', label: 'Surprise Quiz', conductedMax: 10, maxMarks: 10 }],
      actionType: 'draft'
    };
    const resMissingFields = await apiPost('/api/marks/submit', missingFieldsPayload, tokenFaculty);
    assert(resMissingFields.status === 400, 'Payload Safety: Missing classId rejected with HTTP 400');
    assert(resMissingFields.body?.error === 'Missing required fields.', 'Payload Safety: Returns correct validation error message');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 9: PHASE 2 SCHEMA COMPATIBILITY (DIRECT exam_date COLUMN)
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 9] Phase 2 Schema Compatibility (Direct exam_date Column)');
    // Enable simulated exam_date column in marks_sessions
    mockExamDateColExists = true;
    marksRoutes._resetSchemaCapabilities?.();

    // 9A. New Session Save Draft with direct column
    const phase2Payload = {
      subjectId: 'SUB_PG25_TCL',
      classId: 'CL_1795140566',
      staffId: 'FAC001',
      sessionLabel: 'model_practical',
      examDate: '2026-11-28',
      totalHours: 45,
      components: [
        { typeId: 'embedded_demo', label: 'Hardware Interfacing Demo', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_PG1', componentIndex: 0, marksObtained: 92 }
      ],
      attendance: [
        { studentId: 'STU_PG1', hoursAttended: 44, attendanceMark: 5 }
      ],
      actionType: 'draft'
    };

    const sysSettingsCountBefore = state.system_settings.length;
    const resPhase2New = await apiPost('/api/marks/submit', phase2Payload, tokenFaculty);
    assert(resPhase2New.status === 200, 'Phase 2: Save Draft succeeded with HTTP 200 when exam_date column exists');
    assert(resPhase2New.body.examDate === '2026-11-28', 'Phase 2: Returned correct examDate');
    const p2SessionId = resPhase2New.body.sessionId;

    // Verify that exam_date was saved directly into marks_sessions and NOT into system_settings
    const savedP2Session = state.marks_sessions.find(s => s.id === p2SessionId);
    assert(savedP2Session !== undefined, 'Phase 2: Session record found in state');
    assert(savedP2Session.exam_date === '2026-11-28', 'Phase 2: Exam date stored directly in marks_sessions table column');
    const settingRecord = state.system_settings.find(s => s.setting_key.includes(String(p2SessionId)));
    assert(settingRecord !== undefined, 'Phase 2: Dual retention in system_settings synchronized for backward compatibility');

    // 9B. Phase 2 In-Place Update (Update exam date and marks)
    const resPhase2Update = await apiPost('/api/marks/submit', {
      ...phase2Payload,
      examDate: '2026-11-30',
      marks: [
        { studentId: 'STU_PG1', componentIndex: 0, marksObtained: 96 }
      ]
    }, tokenFaculty);
    assert(resPhase2Update.status === 200, 'Phase 2: Repeated Save Draft succeeded with HTTP 200');
    assert(resPhase2Update.body.sessionId === p2SessionId, 'Phase 2: In-place session reuse maintained');
    assert(savedP2Session.exam_date === '2026-11-30', 'Phase 2: Direct column updated in-place');

    // 9C. Phase 2 Session Detail Reload
    const resPhase2Reload = await apiGet(`/api/marks/sessions/${p2SessionId}`, tokenFaculty);
    assert(resPhase2Reload.status === 200, 'Phase 2: GET /api/marks/sessions/:id succeeded with HTTP 200');
    assert(resPhase2Reload.body.session?.exam_date === '2026-11-30', 'Phase 2: Session reload returns direct column exam_date');
    assert(resPhase2Reload.body.marks[0].marks_obtained === 96, 'Phase 2: Session reload returns updated marks');

    // 9D. Phase 2 Freeze Marks Protection
    const resPhase2Freeze = await apiPost('/api/marks/submit', {
      ...phase2Payload,
      examDate: '2026-11-30',
      actionType: 'frozen'
    }, tokenFaculty);
    assert(resPhase2Freeze.status === 200, 'Phase 2: Freeze marks succeeded with HTTP 200');
    assert(savedP2Session.status === 'locked', 'Phase 2: Session status locked');

    // Attempting to overwrite frozen Phase 2 session rejected
    const resPhase2Blocked = await apiPost('/api/marks/submit', {
      ...phase2Payload,
      actionType: 'draft'
    }, tokenFaculty);
    assert(resPhase2Blocked.status === 403, 'Phase 2: Frozen session modification rejected with HTTP 403 Forbidden');
    assert(resPhase2Blocked.body?.error && resPhase2Blocked.body.error.includes('locked and frozen'), 'Phase 2: Freeze protection message returned');

    // ─────────────────────────────────────────────────────────────
    // TEST SECTION 10: BACKEND AUTHENTICATION & AUTHORIZATION SECURITY
    // ─────────────────────────────────────────────────────────────
    console.log('\n[SECTION 10] Backend Authentication & Authorization Security');
    const pwfFaculty = computePasswordFingerprint('validpass123');
    const tokenFaculty1 = generateAuthToken({ id: 'FAC001', role: 'faculty', pwf: pwfFaculty });
    const tokenHodCivil = generateAuthToken({ id: 'FAC071', role: 'hod', pwf: pwfFaculty });
    const tokenHodIt = generateAuthToken({ id: 'HOD_IT', role: 'hod', pwf: pwfFaculty });
    const pwfAdmin = computePasswordFingerprint('admin123');
    const tokenAdmin = generateAuthToken({ id: 'ADMIN', role: 'admin', pwf: pwfAdmin });
    const tokenPrincipal = generateAuthToken({ id: 'PRIN', role: 'principal', pwf: pwfAdmin });

    const baseValidPayload = {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      components: [
        { typeId: 'test', label: 'Unit Test', maxMarks: 50, conductedMax: 100 }
      ],
      marks: [
        { studentId: 'STU_001', componentIndex: 0, marksObtained: 45 }
      ],
      actionType: 'draft'
    };

    // 10A. Missing Authentication (No Authorization header)
    const resNoAuth = await apiPost('/api/marks/submit', baseValidPayload);
    assert(resNoAuth.status === 401, 'Auth Security: Missing Authorization header rejected with HTTP 401');
    assert(resNoAuth.body?.error === 'Authentication required to save marks.', 'Auth Security: Returns authentication required error message');

    // 10B. Invalid Authentication (Malformed / tampered token)
    const resBadToken = await apiPost('/api/marks/submit', baseValidPayload, 'invalid.tampered.token');
    assert(resBadToken.status === 401, 'Auth Security: Invalid or tampered token rejected with HTTP 401');

    // 10C. Missing Staff Record (Valid token signature for non-existent staff in registry)
    const tokenGhost = generateAuthToken({ id: 'GHOST_FAC_999', role: 'faculty', pwf: pwfFaculty });
    const resGhost = await apiPost('/api/marks/submit', { ...baseValidPayload, staffId: 'GHOST_FAC_999' }, tokenGhost);
    assert(resGhost.status === 403, 'Auth Security: Non-existent staff in registry rejected with HTTP 403');
    assert(resGhost.body?.error && resGhost.body.error.includes('User not found in staff registry'), 'Auth Security: Returns registry missing message');

    // 10D. Faculty Submitting Their Own Assigned Subject
    const resOwnSubject = await apiPost('/api/marks/submit', baseValidPayload, tokenFaculty1);
    assert(resOwnSubject.status === 200, 'Auth Security: Faculty submitting own assigned subject accepted with HTTP 200');

    // 10E. Faculty Attempting to Spoof Another staffId
    const resSpoofedStaff = await apiPost('/api/marks/submit', {
      ...baseValidPayload,
      staffId: 'FAC002' // Attempting to impersonate FAC002 while logged in as FAC001
    }, tokenFaculty1);
    assert(resSpoofedStaff.status === 403, 'Auth Security: Spoofed staffId rejected with HTTP 403 Forbidden');
    assert(resSpoofedStaff.body?.error === 'Unauthorized: Cannot submit marks on behalf of another faculty member.', 'Auth Security: Returns impersonation denial message');

    // 10F. Faculty Attempting to Submit Another Faculty Member's Subject
    const resUnassignedSub = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_ISOLATION_B', // Assigned to FAC002 in CL_ECE_III
      classId: 'CL_ECE_III',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      components: [{ typeId: 'test', label: 'Test', maxMarks: 50, conductedMax: 100 }],
      actionType: 'draft'
    }, tokenFaculty1);
    assert(resUnassignedSub.status === 403, 'Auth Security: Submitting unassigned subject rejected with HTTP 403 Forbidden');
    assert(resUnassignedSub.body?.error === 'Access denied: You are not the assigned faculty for this subject.', 'Auth Security: Returns faculty assignment denial message');

    // 10G. Faculty Submitting Mismatched Subject/Class Combination
    const resMismatchedClass = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_UG25_THEORY', // Belongs to CL_UG25_CSE
      classId: 'CL_ECE_III', // Mismatched class
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      components: [{ typeId: 'test', label: 'Test', maxMarks: 50, conductedMax: 100 }],
      actionType: 'draft'
    }, tokenFaculty1);
    assert(resMismatchedClass.status === 400, 'Auth Security: Mismatched subject/class combination rejected with HTTP 400 Bad Request');
    assert(resMismatchedClass.body?.error === 'Invalid class: Subject does not belong to the selected class.', 'Auth Security: Returns class mismatch message');

    // 10H. Legitimate Cross-Department PG Assigned Faculty
    // FAC001 (IT HOD) teaching ADCD (SUB_PG25_THEORY) in ME I CSE (CL_1795140566)
    const resCrossDeptPG = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_PG25_THEORY',
      classId: 'CL_1795140566',
      staffId: 'FAC001',
      sessionLabel: 'internal1',
      components: [{ typeId: 'test', label: 'PG Test', maxMarks: 40, conductedMax: 100 }],
      actionType: 'draft'
    }, tokenFaculty1);
    assert(resCrossDeptPG.status === 200, 'Auth Security: Cross-department PG assigned faculty accepted with HTTP 200');

    // 10I. Authorized HOD Access (HOD of IT submitting for IT departmental subject)
    const resHodDept = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_IT_DEPT', // Information Technology department subject
      classId: 'CL_CSE_III',
      staffId: 'HOD_IT',
      sessionLabel: 'internal1',
      components: [{ typeId: 'test', label: 'IT Test', maxMarks: 50, conductedMax: 100 }],
      actionType: 'draft'
    }, tokenHodIt);
    assert(resHodDept.status === 200, 'Auth Security: Authorized HOD for departmental subject accepted with HTTP 200');

    // 10I-2. HOD Arbitrary Caller-Supplied staffId Spoofing Prevention
    const resHodSpoofedStaff = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_IT_DEPT',
      classId: 'CL_CSE_III',
      staffId: 'ARBITRARY_UNAUTHORIZED_STAFF',
      sessionLabel: 'internal1',
      components: [{ typeId: 'test', label: 'IT Test', maxMarks: 50, conductedMax: 100 }],
      actionType: 'draft'
    }, tokenHodIt);
    assert(resHodSpoofedStaff.status === 403, 'Auth Security: HOD submitting arbitrary unassigned staffId rejected with HTTP 403 Forbidden');
    assert(resHodSpoofedStaff.body?.error && resHodSpoofedStaff.body.error.includes('Session owner must be the assigned faculty member or the authorized HOD'), 'Auth Security: Returns HOD session owner validation denial message');

    // 10J. Unauthorized HOD Access (Civil HOD attempting to submit for CSE subject SUB_UG25_THEORY)
    const resHodUnauthorized = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_UG25_THEORY',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC071',
      sessionLabel: 'internal1',
      components: [{ typeId: 'test', label: 'Test', maxMarks: 50, conductedMax: 100 }],
      actionType: 'draft'
    }, tokenHodCivil);
    assert(resHodUnauthorized.status === 403, 'Auth Security: Unauthorized HOD access to external department subject rejected with HTTP 403');
    assert(resHodUnauthorized.body?.error && resHodUnauthorized.body.error.includes('Access denied'), 'Auth Security: Returns HOD access denial message');

    // 10K. Administrator & Principal Access (Universal Overrides)
    const resAdmin = await apiPost('/api/marks/submit', {
      ...baseValidPayload,
      staffId: 'FAC001'
    }, tokenAdmin);
    assert(resAdmin.status === 200, 'Auth Security: Administrator marks submission accepted with HTTP 200');

    const resPrincipal = await apiPost('/api/marks/submit', {
      ...baseValidPayload,
      marks: [{ studentId: 'STU_001', componentIndex: 0, marksObtained: 48 }],
      staffId: 'FAC001'
    }, tokenPrincipal);
    assert(resPrincipal.status === 200, 'Auth Security: Principal marks submission accepted with HTTP 200');

    // 10L. Effective Staff Identity in Audit Log (Tamper-Proof Attribution)
    const [latestAuditLog] = state.marks_audit_logs.slice(-1);
    assert(latestAuditLog !== undefined, 'Auth Security: Audit log entry recorded');
    assert(latestAuditLog[6] === 'PRIN', 'Auth Security: Audit log correctly attributes user_id to verified token actor (PRIN)');

    // 10M. Administrator Saving on Behalf of Faculty (Attendance, Hours, Internal Exam, Lab Audit Attribution)
    const notifCountBeforeSection10M = state.notifications.length;
    const resAdminComprehensive = await apiPost('/api/marks/submit', {
      ...baseValidPayload,
      staffId: 'FAC001',
      marks: [{ studentId: 'STU_001', componentIndex: 0, marksObtained: 49 }],
      attendance: [{
        studentId: 'STU_001',
        hoursAttended: 27,
        actualTakenHours: 27,
        attendanceMark: 4,
        internalExamMark: 82,
        labAttendance: 27,
        labMark: 85
      }],
      actionType: 'draft'
    }, tokenAdmin);
    assert(resAdminComprehensive.status === 200, 'Auth Security: Admin comprehensive Save Draft accepted with HTTP 200');

    // Check session ownership remains target faculty (FAC001)
    const adminSavedSession = state.marks_sessions.find(s => s.id === resAdminComprehensive.body.sessionId);
    assert(adminSavedSession !== undefined, 'Auth Security: Session exists in state');
    assert(adminSavedSession.staff_id === 'FAC001', 'Auth Security: Faculty session ownership preserved as target faculty (FAC001)');

    // Verify all audit logs attribute user_id to ADMIN (the authenticated actor), not FAC001
    const recentAdminAudit = state.marks_audit_logs.filter(l => l[0] === resAdminComprehensive.body.sessionId);
    const adminMarksLog = recentAdminAudit.find(l => l[3] === 'marks_obtained' && l[5] === '49');
    const adminAttMarkLog = recentAdminAudit.find(l => l[3] === 'attendance_mark' && l[5] === '3');
    const adminHoursLog = recentAdminAudit.find(l => l[3] === 'hours_attended' && l[5] === '27');
    const adminExamLog = recentAdminAudit.find(l => l[3] === 'internal_exam_mark' && l[5] === '82');
    const adminLabLog = recentAdminAudit.find(l => l[3] === 'lab_mark' && l[5] === '85');

    assert(adminMarksLog && adminMarksLog[6] === 'ADMIN', 'Auth Security: Marks audit correctly attributes user_id to ADMIN actor');
    assert(adminAttMarkLog && adminAttMarkLog[6] === 'ADMIN', 'Auth Security: Attendance mark audit correctly attributes user_id to ADMIN actor');
    assert(adminHoursLog && adminHoursLog[6] === 'ADMIN', 'Auth Security: Hours attended audit correctly attributes user_id to ADMIN actor');
    assert(adminExamLog && adminExamLog[6] === 'ADMIN', 'Auth Security: Internal exam audit correctly attributes user_id to ADMIN actor');
    assert(adminLabLog && adminLabLog[6] === 'ADMIN', 'Auth Security: Lab mark audit correctly attributes user_id to ADMIN actor');

    // 10N. Ordinary Faculty Saving Own Marks (Correct Attribution to Faculty Actor)
    const resFacultyComprehensive = await apiPost('/api/marks/submit', {
      ...baseValidPayload,
      staffId: 'FAC001',
      marks: [{ studentId: 'STU_001', componentIndex: 0, marksObtained: 50 }],
      attendance: [{
        studentId: 'STU_001',
        hoursAttended: 30,
        actualTakenHours: 30,
        attendanceMark: 5,
        internalExamMark: 95,
        labAttendance: 30,
        labMark: 96
      }],
      actionType: 'draft'
    }, tokenFaculty1);
    assert(resFacultyComprehensive.status === 200, 'Auth Security: Faculty comprehensive Save Draft accepted with HTTP 200');

    const facSavedSession = state.marks_sessions.find(s => s.id === resFacultyComprehensive.body.sessionId);
    assert(facSavedSession.staff_id === 'FAC001', 'Auth Security: Faculty session ownership is FAC001');

    const recentFacAudit = state.marks_audit_logs.filter(l => l[0] === resFacultyComprehensive.body.sessionId);
    const facMarksLog = recentFacAudit.find(l => l[3] === 'marks_obtained' && l[5] === '50');
    const facAttMarkLog = recentFacAudit.find(l => l[3] === 'attendance_mark' && l[5] === '5');
    const facHoursLog = recentFacAudit.find(l => l[3] === 'hours_attended' && l[5] === '30');
    const facExamLog = recentFacAudit.find(l => l[3] === 'internal_exam_mark' && l[5] === '95');
    const facLabLog = recentFacAudit.find(l => l[3] === 'lab_mark' && l[5] === '96');

    assert(facMarksLog && facMarksLog[6] === 'FAC001', 'Auth Security: Faculty marks audit attributes user_id to FAC001');
    assert(facAttMarkLog && facAttMarkLog[6] === 'FAC001', 'Auth Security: Faculty attendance mark audit attributes user_id to FAC001');
    assert(facHoursLog && facHoursLog[6] === 'FAC001', 'Auth Security: Faculty hours attended audit attributes user_id to FAC001');
    assert(facExamLog && facExamLog[6] === 'FAC001', 'Auth Security: Faculty internal exam audit attributes user_id to FAC001');
    assert(facLabLog && facLabLog[6] === 'FAC001', 'Auth Security: Faculty lab mark audit attributes user_id to FAC001');

    // 10O. Exam-Date Fallback Failure & Transaction Rollback
    const sessionCountBeforeFail = state.marks_sessions.length;
    mockFailSettingsInsert = true;

    const resFailExamDate = await apiPost('/api/marks/submit', {
      subjectId: 'SUB_UG25_PRAC',
      classId: 'CL_UG25_CSE',
      staffId: 'FAC001',
      sessionLabel: 'internal2',
      examDate: '2026-12-20',
      components: [{ typeId: 'lab', label: 'Lab Experiment', maxMarks: 50, conductedMax: 100 }],
      marks: [{ studentId: 'STU_001', componentIndex: 0, marksObtained: 42 }],
      actionType: 'draft'
    }, tokenFaculty1);

    mockFailSettingsInsert = false;

    assert(resFailExamDate.status === 500, 'Error Handling: Exam-date settings failure returns HTTP 500');
    assert(resFailExamDate.body?.error && resFailExamDate.body.error.includes('Failed to persist exam date in settings'), 'Error Handling: Error message clearly identifies exam-date persistence failure');
    assert(state.marks_sessions.length === sessionCountBeforeFail, 'Error Handling: Transaction rollback verified - uncommitted session discarded from state');

    // 10P. Protection: Zero Freeze Notifications for Draft Operations
    assert(state.notifications.length === notifCountBeforeSection10M, 'Protection: Exactly zero notifications dispatched during draft saves');

    console.log('\n================================================================');
    console.log(`ALL TESTS PASSED: ${passedTests} / ${totalTests} assertions verified.`);
    console.log('Zero exam_date SQL errors. Complete UG/PG 2021/2025 Save Draft coverage.');
    console.log('================================================================\n');

  } finally {
    // Restore DB methods
    db.execute = origExecute;
    db.query = origQuery;
    db.getConnection = origGetConnection;

    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
  }
}

runAllTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Test suite failed:', err);
    process.exit(1);
  });

