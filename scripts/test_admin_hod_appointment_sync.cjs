/**
 * test_admin_hod_appointment_sync.cjs
 * In-memory transactional regression suite for HOD Appointment Integration in Admin Manage Staffs.
 */
const express = require('../server/node_modules/express');
const http = require('http');

const dotenv = require('../server/node_modules/dotenv');
dotenv.config = () => ({ parsed: {} });
const mysql = require('../server/node_modules/mysql2/promise');
mysql.createPool = () => { throw new Error('Live DB disabled'); };

const adminRoutes = require('../server/routes/admin.js').default || require('../server/routes/admin.js');
const db = require('../server/db.js').default || require('../server/db.js');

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
  const initialState = () => ({
    hasAppointmentTable: true,
    nextApptId: 10,
    staffs: [
      { id: 'FAC001', name: 'Prof. IT One', short_name: 'IT1', designation: 'AP', role: 'faculty', class_role: null, email: 'it1@nscet.org', password: 'faculty123', employee_id: 'E1', department: 'Information Technology', is_password_changed: 0 },
      { id: 'FAC009', name: 'Prof. IT Two', short_name: 'IT2', designation: 'AP', role: 'faculty', class_role: null, email: 'it2@nscet.org', password: 'secret_custom_password', employee_id: 'E2', department: 'Information Technology', is_password_changed: 1 },
      { id: 'FAC002', name: 'Dr. C. Chithra', short_name: 'CC', designation: 'HOD', role: 'hod', class_role: null, email: 'chithra@nscet.org', password: 'faculty123', employee_id: 'E3', department: 'Science and Humanities', is_password_changed: 0 },
      { id: 'S_CHITRA', name: 'Dr. C. Chithra', short_name: 'CC', designation: 'HOD', role: 'hod', class_role: null, email: 'chithra@nscet.org', password: 'faculty123', employee_id: 'E3', department: 'Science and Humanities', is_password_changed: 0 },
    ],
    appointments: [
      { id: 1, department_code: 'S&H', department_name: 'Science and Humanities', staff_id: 'FAC002', effective_from: '2025-06-01 00:00:00', effective_to: null, is_active: 1, notes: 'Initial S&H HOD' }
    ]
  });

  let state = initialState();
  let txSnapshot = null;

  function makeExecutor(isTx) {
    return async function execute(sql, params = []) {
      const q = sql.trim();

      if (q.includes('department_hod_appointments') && !state.hasAppointmentTable) {
        throw Object.assign(new Error("Table 'college_cms.department_hod_appointments' doesn't exist"), {
          code: 'ER_NO_SUCH_TABLE', errno: 1146, sqlState: '42S02'
        });
      }

      if (q === 'SELECT 1 FROM department_hod_appointments LIMIT 1') {
        return [[{ 1: 1 }], []];
      }

      if (q.includes('FROM staffs ORDER BY name ASC')) {
        return [state.staffs.map(s => ({ ...s })), []];
      }

      if (q.startsWith('SELECT staff_id, department_code, department_name, effective_from FROM department_hod_appointments WHERE is_active = 1')) {
        return [state.appointments.filter(a => a.is_active === 1).map(a => ({ ...a })), []];
      }

      if (q.startsWith('SELECT id FROM staffs WHERE id = ?')) {
        const id = params[0];
        const emails = params.slice(1).map(e => String(e).toLowerCase());
        return [state.staffs.filter(s => s.id === id || emails.includes(String(s.email).toLowerCase())).map(s => ({ id: s.id })), []];
      }

      if (q.includes('FROM staffs WHERE id = ?')) {
        return [state.staffs.filter(s => s.id === params[0]).map(s => ({ ...s })), []];
      }

      if (q.startsWith('UPDATE staffs SET email = ?, role = ?')) {
        const newEmail = params[0];
        const cleanRole = params[1];
        const idIdx = q.indexOf('WHERE id = ?');
        // Extract trailing WHERE params
        const wherePart = q.slice(idIdx);
        const whereCount = (wherePart.match(/\?/g) || []).length;
        const setParams = params.slice(2, params.length - whereCount);
        const whereParams = params.slice(params.length - whereCount);
        const targetId = whereParams[0];
        const targetEmails = whereParams.slice(1).map(e => String(e).toLowerCase());

        // Parse SET clauses in order
        const setClause = q.slice('UPDATE staffs SET '.length, idIdx);
        const fields = setClause.split(',').map(s => s.trim().split('=')[0].trim());

        for (const s of state.staffs) {
          if (s.id === targetId || targetEmails.includes(String(s.email).toLowerCase())) {
            s.email = newEmail;
            s.role = cleanRole;
            let idx = 0;
            for (const f of fields.slice(2)) {
              if (f === 'is_password_changed') {
                s.is_password_changed = 0;
              } else if (f === 'class_role') {
                s.class_role = 'Class Coordinator';
              } else {
                s[f] = setParams[idx++];
              }
            }
          }
        }
        return [{ affectedRows: 1 }, []];
      }

      if (q.startsWith('UPDATE classes SET')) {
        return [{ affectedRows: 0 }, []];
      }

      if (q.startsWith('SELECT id, department_code, department_name, staff_id, effective_from') && q.includes('FROM department_hod_appointments')) {
        const ids = new Set(params.map(String));
        return [state.appointments.filter(a => a.is_active === 1 && ids.has(String(a.staff_id))).map(a => ({ ...a })), []];
      }

      if (q.startsWith('SELECT dha.id, dha.staff_id')) {
        const deptCode = params[0];
        return [
          state.appointments
            .filter(a => a.is_active === 1 && a.department_code === deptCode)
            .map(a => {
              const st = state.staffs.find(s => s.id === a.staff_id);
              return { id: a.id, staff_id: a.staff_id, staff_name: st?.name || null };
            }),
          []
        ];
      }

      if (q.startsWith('UPDATE department_hod_appointments')) {
        const apptId = params[params.length - 1];
        const appt = state.appointments.find(a => a.id === apptId);
        if (appt) {
          appt.is_active = 0;
          appt.effective_to = params.length === 3 ? params[0] : '2026-12-01 12:00:00';
          const noteVal = params.length === 3 ? params[1] : params[0];
          if (noteVal) appt.notes = noteVal;
        }
        return [{ affectedRows: appt ? 1 : 0 }, []];
      }

      if (q.startsWith('INSERT INTO department_hod_appointments')) {
        const [deptCode, deptName, staffId, effFrom, notes] = params;
        const dup = state.appointments.find(a => a.is_active === 1 && a.department_code === deptCode);
        if (dup) {
          throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY', errno: 1062 });
        }
        state.appointments.push({
          id: state.nextApptId++,
          department_code: deptCode,
          department_name: deptName,
          staff_id: staffId,
          effective_from: effFrom,
          effective_to: null,
          is_active: 1,
          notes
        });
        return [{ insertId: state.nextApptId - 1 }, []];
      }

      if (q.startsWith('SELECT id FROM department_hod_appointments WHERE staff_id IN')) {
        const ids = new Set(params.map(String));
        return [state.appointments.filter(a => ids.has(String(a.staff_id))).slice(0, 1).map(a => ({ id: a.id })), []];
      }

      return [[], []];
    };
  }

  db.execute = makeExecutor(false);
  db.query = db.execute;
  db.getConnection = async () => ({
    execute: makeExecutor(true),
    beginTransaction: async () => {
      txSnapshot = JSON.stringify({ staffs: state.staffs, appointments: state.appointments, nextApptId: state.nextApptId });
    },
    commit: async () => { txSnapshot = null; },
    rollback: async () => {
      if (txSnapshot) {
        const snap = JSON.parse(txSnapshot);
        state.staffs = snap.staffs;
        state.appointments = snap.appointments;
        state.nextApptId = snap.nextApptId;
        txSnapshot = null;
      }
    },
    release: () => {}
  });

  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);

  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  function req(method, urlPath, body = null) {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const r = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
      }, res => {
        let out = '';
        res.on('data', c => (out += c));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out || '{}') }));
      });
      r.on('error', reject);
      if (payload) r.write(payload);
      r.end();
    });
  }

  try {
    // 1. GET /credentials never exposes passwords
    const rList = await req('GET', '/api/admin/credentials');
    check(
      rList.status === 200 &&
      Array.isArray(rList.body) &&
      rList.body.every(u => !('password' in u)) &&
      rList.body.find(u => u.id === 'FAC002')?.active_hod_appointment?.department_code === 'S&H',
      '1. GET /api/admin/credentials omits password and attaches active_hod_appointment'
    );

    // 2. Promote faculty -> HOD without effective_from -> 400 + rollback
    const rNoDate = await req('PUT', '/api/admin/credentials/FAC001', {
      email: 'it1@nscet.org', role: 'hod', department: 'Information Technology'
    });
    check(
      rNoDate.status === 400 && state.staffs.find(s => s.id === 'FAC001').role === 'faculty',
      '2. Assign HOD without effective_from rejected (400) and rolled back'
    );

    // 3. Promote faculty -> HOD with invalid department ('Other') -> 400 + rollback
    const rBadDept = await req('PUT', '/api/admin/credentials/FAC001', {
      email: 'it1@nscet.org', role: 'hod', department: 'Other', effective_from: '2026-12-01'
    });
    check(
      rBadDept.status === 400 && state.staffs.find(s => s.id === 'FAC001').role === 'faculty',
      '3. Assign HOD with invalid department rejected (400) and rolled back'
    );

    // 4. Promote faculty -> HOD with valid dept + effective_from -> 200 + 1 active IT appointment
    const rPromote = await req('PUT', '/api/admin/credentials/FAC001', {
      email: 'it1@nscet.org', role: 'hod', department: 'Information Technology', effective_from: '2026-12-01'
    });
    const itAppts = state.appointments.filter(a => a.department_code === 'IT' && a.is_active === 1);
    check(
      rPromote.status === 200 && itAppts.length === 1 && itAppts[0].staff_id === 'FAC001',
      '4. Promote faculty -> HOD creates 1 active IT appointment'
    );

    // 5. Normal edit on existing HOD (email/name) creates 0 duplicate appointments
    const beforeCount = state.appointments.length;
    const rNormalEdit = await req('PUT', '/api/admin/credentials/FAC001', {
      email: 'it1_updated@nscet.org', name: 'Dr. IT One', role: 'hod', department: 'Information Technology'
    });
    check(
      rNormalEdit.status === 200 && state.appointments.length === beforeCount && rNormalEdit.body.hodAppointment?.action === 'UNCHANGED',
      '5. Normal edit on existing HOD creates 0 duplicate appointments'
    );

    // 6. Second staff promoted to HOD in occupied IT dept -> 409 Conflict + rollback (no auto-replace)
    const rConflict = await req('PUT', '/api/admin/credentials/FAC009', {
      email: 'it2@nscet.org', role: 'hod', department: 'Information Technology', effective_from: '2026-12-02'
    });
    check(
      rConflict.status === 409 &&
      state.staffs.find(s => s.id === 'FAC009').role === 'faculty' &&
      state.appointments.filter(a => a.department_code === 'IT' && a.is_active === 1).length === 1,
      '6. Occupied department rejects second HOD with 409 and rolls back'
    );

    // 7. Change HOD department (IT -> Civil Engineering) closes IT and opens Civil
    const rDeptChange = await req('PUT', '/api/admin/credentials/FAC001', {
      email: 'it1_updated@nscet.org', role: 'hod', department: 'Civil Engineering', effective_from: '2026-12-02'
    });
    const closedIt = state.appointments.find(a => a.department_code === 'IT' && a.staff_id === 'FAC001');
    const activeCivil = state.appointments.filter(a => a.department_code === 'CIVIL' && a.is_active === 1);
    check(
      rDeptChange.status === 200 && closedIt.is_active === 0 && closedIt.effective_to !== null && activeCivil.length === 1,
      '7. HOD department change closes old appointment and opens new one'
    );

    // 8. Demote HOD -> faculty closes active appointment and preserves history
    const rDemote = await req('PUT', '/api/admin/credentials/FAC001', {
      email: 'it1_updated@nscet.org', role: 'faculty', department: 'Civil Engineering'
    });
    check(
      rDemote.status === 200 &&
      state.appointments.filter(a => a.staff_id === 'FAC001' && a.is_active === 1).length === 0 &&
      state.appointments.filter(a => a.staff_id === 'FAC001').length === 2,
      '8. Demoting HOD closes active appointment and preserves historical rows'
    );

    // 9. Duplicate email staff rows (FAC002 + S_CHITRA) sync without creating duplicate appointments
    const rDupEdit = await req('PUT', '/api/admin/credentials/S_CHITRA', {
      email: 'chithra@nscet.org', name: 'Dr. C. Chithra', role: 'hod', department: 'Science and Humanities'
    });
    check(
      rDupEdit.status === 200 &&
      state.appointments.filter(a => a.department_code === 'S&H' && a.is_active === 1).length === 1,
      '9. Duplicate email staff rows sync without duplicate S&H appointment'
    );

    // 10. DELETE staff with appointment history rejected (409) to preserve audit trail
    const rDel = await req('DELETE', '/api/admin/credentials/FAC001');
    check(rDel.status === 409, '10. DELETE staff with appointment history returns 409');

    // 11. Missing department_hod_appointments table (errno 1146) gracefully skips appointment sync
    state.hasAppointmentTable = false;
    const rNoTable = await req('PUT', '/api/admin/credentials/FAC009', {
      email: 'it2@nscet.org', role: 'hod', department: 'Information Technology'
    });
    check(
      rNoTable.status === 200 && rNoTable.body.hodAppointment?.skipped === true,
      '11. Missing appointment table (1146) gracefully skips sync without error'
    );

    console.log(`\nSummary: ${passed}/${total} passed`);
  } finally {
    server.close();
  }
}

run().then(() => process.exit(0)).catch(err => {
  console.error(err);
  process.exit(1);
});
