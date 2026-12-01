import express from 'express';
import db from '../db.js';
import { getStaffMatchingKeys } from '../deduplicate_staff.js';

import { canonicalizeDepartment } from './marks.js';

const router = express.Router();

const ADMIN_CANONICAL_TO_DEPT_CODE = {
  'Information Technology': 'IT',
  'Computer Science and Engineering': 'CSE',
  'Artificial Intelligence and Data Science': 'AI&DS',
  'Electrical and Electronics Engineering': 'EEE',
  'Electronics and Communication Engineering': 'ECE',
  'Mechanical Engineering': 'MECH',
  'Civil Engineering': 'CIVIL',
  'Science and Humanities': 'S&H'
};

function parseEffectiveFromDateTime(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  const trimmed = String(rawValue).trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return null;
    return `${trimmed} 00:00:00`;
  }

  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(trimmed)) {
    const normalized = trimmed.replace('T', ' ').slice(0, 19);
    const withSeconds = normalized.length === 16 ? `${normalized}:00` : normalized;
    const d = new Date(withSeconds.replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return null;
    return withSeconds;
  }

  return null;
}

async function syncHodAppointmentInTransaction(conn, {
  primaryStaffId,
  matchedStaffIds,
  newRole,
  newDepartment,
  effectiveFrom,
  notes
}) {
  try {
    await conn.execute('SELECT 1 FROM department_hod_appointments LIMIT 1');
  } catch (probeErr) {
    if (probeErr && (probeErr.code === 'ER_NO_SUCH_TABLE' || probeErr.errno === 1146 || probeErr.sqlState === '42S02')) {
      return { skipped: true, reason: 'MISSING_TABLE' };
    }
    throw probeErr;
  }

  const staffIds = Array.from(new Set((matchedStaffIds || [primaryStaffId]).filter(Boolean).map(String)));
  if (staffIds.length === 0) return { skipped: true, reason: 'NO_STAFF_ID' };

  const placeholders = staffIds.map(() => '?').join(', ');
  const [activeForStaff] = await conn.execute(
    `SELECT id, department_code, department_name, staff_id, effective_from
     FROM department_hod_appointments
     WHERE staff_id IN (${placeholders}) AND is_active = 1`,
    staffIds
  );

  const targetRole = String(newRole || '').trim().toLowerCase();

  if (targetRole !== 'hod') {
    if (activeForStaff.length > 0) {
      for (const appt of activeForStaff) {
        await conn.execute(
          `UPDATE department_hod_appointments
           SET is_active = 0,
               effective_to = GREATEST(effective_from, NOW()),
               notes = COALESCE(?, notes)
           WHERE id = ?`,
          [notes || null, appt.id]
        );
      }
      return { action: 'CLOSED', closedCount: activeForStaff.length };
    }
    return { action: 'NONE' };
  }

  const canonicalDept = canonicalizeDepartment(newDepartment);
  const deptCode = canonicalDept ? ADMIN_CANONICAL_TO_DEPT_CODE[canonicalDept] : null;
  if (!canonicalDept || !deptCode) {
    const err = new Error('A valid canonical academic department is required when assigning the HOD role.');
    err.status = 400;
    throw err;
  }

  const sameDeptActive = activeForStaff.find(a => a.department_code === deptCode);
  const otherDeptActive = activeForStaff.filter(a => a.department_code !== deptCode);

  if (sameDeptActive && otherDeptActive.length === 0) {
    return { action: 'UNCHANGED', appointmentId: sameDeptActive.id };
  }

  const parsedEffectiveFrom = parseEffectiveFromDateTime(effectiveFrom);
  if (!parsedEffectiveFrom) {
    const err = new Error('An institutionally approved effective date (effective_from) is required for new or changed HOD appointments.');
    err.status = 400;
    throw err;
  }

  for (const appt of otherDeptActive) {
    await conn.execute(
      `UPDATE department_hod_appointments
       SET is_active = 0,
           effective_to = GREATEST(effective_from, ?),
           notes = COALESCE(?, notes)
       WHERE id = ?`,
      [parsedEffectiveFrom, notes || null, appt.id]
    );
  }

  const [deptActiveRows] = await conn.execute(
    `SELECT dha.id, dha.staff_id, s.name AS staff_name
     FROM department_hod_appointments dha
     LEFT JOIN staffs s ON s.id = dha.staff_id
     WHERE dha.department_code = ? AND dha.is_active = 1`,
    [deptCode]
  );

  const conflictingHod = (deptActiveRows || []).find(r => !staffIds.includes(String(r.staff_id)));
  if (conflictingHod) {
    const err = new Error(
      `Department "${canonicalDept}" already has an active HOD (${conflictingHod.staff_name || conflictingHod.staff_id}). Close the existing HOD appointment before appointing a new HOD.`
    );
    err.status = 409;
    throw err;
  }

  if (sameDeptActive) {
    return { action: 'UNCHANGED', appointmentId: sameDeptActive.id };
  }

  const canonicalStaffId = String(activeForStaff[0]?.staff_id || primaryStaffId);
  await conn.execute(
    `INSERT INTO department_hod_appointments
       (department_code, department_name, staff_id, effective_from, effective_to, is_active, notes)
     VALUES (?, ?, ?, ?, NULL, 1, ?)`,
    [
      deptCode,
      canonicalDept,
      canonicalStaffId,
      parsedEffectiveFrom,
      notes || `Appointed via Admin Manage Staffs (${canonicalDept})`
    ]
  );

  return {
    action: otherDeptActive.length > 0 ? 'REASSIGNED' : 'APPOINTED',
    departmentCode: deptCode,
    departmentName: canonicalDept,
    staffId: canonicalStaffId,
    effectiveFrom: parsedEffectiveFrom
  };
}

// ─────────────────────────────────────────────────────────────
// GET /api/admin/staffs
// List all staffs for the Admin Panel
// ─────────────────────────────────────────────────────────────
router.get('/staffs', async (req, res) => {
  try {
    const [rows] = await db.execute(
      'SELECT id, name, short_name, email, role, department, is_password_changed FROM staffs ORDER BY name ASC'
    );
    res.json(rows);
  } catch (err) {
    console.error('GET /admin/staffs error:', err);
    res.status(500).json({ error: 'Failed to fetch staffs.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/admin/credentials
// List all staff credentials (including email, password, role)
// ─────────────────────────────────────────────────────────────
router.get('/credentials', async (req, res) => {
  try {
    const [rows] = await db.execute(
      'SELECT id, name, short_name, designation, role, email, password, employee_id, department, is_password_changed FROM staffs ORDER BY name ASC'
    );

    let activeApptByStaffId = new Map();
    try {
      const [apptRows] = await db.execute(
        'SELECT staff_id, department_code, department_name, effective_from FROM department_hod_appointments WHERE is_active = 1'
      );
      for (const a of (apptRows || [])) {
        activeApptByStaffId.set(String(a.staff_id), {
          department_code: a.department_code,
          department_name: a.department_name,
          effective_from: a.effective_from
        });
      }
    } catch (apptErr) {
      if (!(apptErr && (apptErr.code === 'ER_NO_SUCH_TABLE' || apptErr.errno === 1146 || apptErr.sqlState === '42S02'))) {
        throw apptErr;
      }
    }

    // Deduplicate by email so Manage Staffs displays a single unified entry per person (never expose passwords)
    const seen = new Map();
    rows.forEach(r => {
      const key = (r.email || '').toLowerCase().trim() || r.id;
      const isDefault = !r.password || r.password === 'faculty123';
      const hasCustom = Boolean(r.is_password_changed || !isDefault);
      const appt = activeApptByStaffId.get(String(r.id)) || null;

      if (!seen.has(key)) {
        const { password: _omitted, ...safeRow } = r;
        seen.set(key, {
          ...safeRow,
          is_default_password: isDefault,
          has_custom_password: hasCustom,
          active_hod_appointment: appt
        });
      } else {
        const existing = seen.get(key);
        if (r.is_password_changed) existing.is_password_changed = 1;
        if (hasCustom) {
          existing.has_custom_password = true;
          existing.is_default_password = false;
        }
        if (r.role === 'hod') existing.role = 'hod';
        if (r.employee_id && !existing.employee_id) existing.employee_id = r.employee_id;
        if (r.designation && !existing.designation) existing.designation = r.designation;
        if (r.department && !existing.department) existing.department = r.department;
        if (appt && !existing.active_hod_appointment) existing.active_hod_appointment = appt;
      }
    });
    res.json(Array.from(seen.values()));
  } catch (err) {
    console.error('GET /admin/credentials error:', err);
    res.status(500).json({ error: 'Failed to fetch staff credentials.' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/admin/credentials
// Create a new staff account credential (and HOD appointment if role === 'hod')
// ─────────────────────────────────────────────────────────────
router.post('/credentials', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const { id, name, short_name, designation, email, password, role, employee_id, department, effective_from, appointment_notes } = req.body;
    if (!id || !name || !email) {
      return res.status(400).json({ error: 'Staff ID, Name, and Email are required.' });
    }

    const pwdValue = password || null;
    const cleanRole = role || 'faculty';

    await conn.beginTransaction();

    await conn.execute(
      `INSERT INTO staffs (id, name, short_name, designation, role, email, password, employee_id, department)
       VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, 'faculty123'), ?, ?)
       ON DUPLICATE KEY UPDATE
         name=VALUES(name), short_name=VALUES(short_name), designation=VALUES(designation),
         role=VALUES(role), email=VALUES(email),
         password=IF(VALUES(password) IS NOT NULL AND VALUES(password) != '', VALUES(password), password),
         employee_id=VALUES(employee_id), department=VALUES(department)`,
      [id, name, short_name || null, designation || null, cleanRole, email, pwdValue, employee_id || null, department || null]
    );

    const hodSync = await syncHodAppointmentInTransaction(conn, {
      primaryStaffId: id,
      matchedStaffIds: [id],
      newRole: cleanRole,
      newDepartment: department,
      effectiveFrom: effective_from,
      notes: appointment_notes
    });

    await conn.commit();
    res.status(201).json({
      success: true,
      message: 'Staff credential saved successfully.',
      hodAppointment: hodSync
    });
  } catch (err) {
    await conn.rollback();
    console.error('POST /admin/credentials error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to save staff credential.' });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/admin/credentials/:id
// Update email, password, role, posting, designation, etc. for a staff account and synchronize across all associated records
// ─────────────────────────────────────────────────────────────
router.put('/credentials/:id', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const { id } = req.params;
    const { email, password, name, short_name, designation, role, employee_id, department, effective_from, appointment_notes } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    await conn.beginTransaction();

    // 1. Fetch current staff row to retrieve existing email, name, role, department
    const [existingRows] = await conn.execute(
      'SELECT id, name, short_name, designation, role, class_role, email, employee_id, department FROM staffs WHERE id = ?',
      [id]
    );

    const oldStaff = existingRows[0] || {};
    const oldEmail = (oldStaff.email || '').trim().toLowerCase();
    const newEmail = email.trim().toLowerCase();
    const cleanRole = role || oldStaff.role || 'faculty';
    const cleanDept = department !== undefined ? department : oldStaff.department;
    const cleanName = name || oldStaff.name;

    // 2. Build multi-field update statement
    let sql = `UPDATE staffs SET email = ?, role = ?`;
    const params = [newEmail, cleanRole];

    if (password) {
      sql += `, password = ?, is_password_changed = 0`;
      params.push(password);
    }
    if (name) {
      sql += `, name = ?`;
      params.push(name);
    }
    if (short_name !== undefined) {
      sql += `, short_name = ?`;
      params.push(short_name);
    }
    if (designation !== undefined) {
      sql += `, designation = ?`;
      params.push(designation);
    }
    if (employee_id !== undefined) {
      sql += `, employee_id = ?`;
      params.push(employee_id);
    }
    if (department !== undefined) {
      sql += `, department = ?`;
      params.push(department);
    }
    if (cleanRole === 'class_coordinator') {
      sql += `, class_role = 'Class Coordinator'`;
    }

    // Synchronize across all duplicate rows matching ID, old email, or new email
    sql += ` WHERE id = ?`;
    params.push(id);
    if (oldEmail) {
      sql += ` OR (LOWER(email) = ? AND email != '')`;
      params.push(oldEmail);
    }
    if (newEmail && newEmail !== oldEmail) {
      sql += ` OR (LOWER(email) = ? AND email != '')`;
      params.push(newEmail);
    }

    await conn.execute(sql, params);

    // Collect all matched staff IDs (primary ID + email-synced duplicate rows)
    let matchSql = 'SELECT id FROM staffs WHERE id = ?';
    const matchParams = [id];
    if (oldEmail) {
      matchSql += " OR (LOWER(email) = ? AND email != '')";
      matchParams.push(oldEmail);
    }
    if (newEmail && newEmail !== oldEmail) {
      matchSql += " OR (LOWER(email) = ? AND email != '')";
      matchParams.push(newEmail);
    }
    const [matchedRows] = await conn.execute(matchSql, matchParams);
    const matchedStaffIds = Array.from(new Set([id, ...(matchedRows || []).map(r => r.id)].filter(Boolean).map(String)));

    // 3. If name changed and staff was class coordinator in any class, update classes table as well
    if (cleanName && oldStaff.name && oldStaff.name !== cleanName) {
      await conn.execute(
        `UPDATE classes SET class_coordinator = ? WHERE class_coordinator = ?`,
        [cleanName, oldStaff.name]
      );
      await conn.execute(
        `UPDATE classes SET asst_coordinator = ? WHERE asst_coordinator = ?`,
        [cleanName, oldStaff.name]
      );
    }

    // 4. Synchronize department_hod_appointments transactionally
    const hodSync = await syncHodAppointmentInTransaction(conn, {
      primaryStaffId: id,
      matchedStaffIds,
      newRole: cleanRole,
      newDepartment: cleanDept,
      effectiveFrom: effective_from,
      notes: appointment_notes
    });

    await conn.commit();
    res.json({
      success: true,
      message: 'Staff credentials and posting updated successfully across all records.',
      hodAppointment: hodSync
    });
  } catch (err) {
    await conn.rollback();
    console.error('PUT /admin/credentials error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to update staff credentials.' });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/admin/credentials/:id
// Delete staff account and safely decouple linked assignments
// ─────────────────────────────────────────────────────────────
router.delete('/credentials/:id', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const { id } = req.params;
    await conn.beginTransaction();

    const [staffRows] = await conn.execute('SELECT id, name, email FROM staffs WHERE id = ?', [id]);
    if (staffRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: 'Staff member not found.' });
    }

    const staffEmail = (staffRows[0]?.email || '').trim().toLowerCase();
    const staffName = staffRows[0]?.name;

    // Preserve historical HOD appointments (fk_dha_staff uses ON DELETE RESTRICT)
    try {
      const [idMatches] = staffEmail
        ? await conn.execute('SELECT id FROM staffs WHERE id = ? OR (LOWER(email) = ? AND email != "")', [id, staffEmail])
        : [[{ id }]];
      const allIds = Array.from(new Set([id, ...(idMatches || []).map(r => r.id)].filter(Boolean).map(String)));
      const ph = allIds.map(() => '?').join(', ');
      const [apptHist] = await conn.execute(
        `SELECT id FROM department_hod_appointments WHERE staff_id IN (${ph}) LIMIT 1`,
        allIds
      );
      if (apptHist.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          error: 'Cannot delete a staff account with HOD appointment history. Change their role to Faculty instead to close the appointment and preserve audit history.'
        });
      }
    } catch (histErr) {
      if (!(histErr && (histErr.code === 'ER_NO_SUCH_TABLE' || histErr.errno === 1146 || histErr.sqlState === '42S02'))) {
        throw histErr;
      }
    }

    // Safely reassign subjects to NULL so subject references don't fail
    await conn.execute('UPDATE subjects SET faculty_id = NULL WHERE faculty_id = ?', [id]);
    if (staffEmail) {
      await conn.execute(
        'UPDATE subjects SET faculty_id = NULL WHERE faculty_id IN (SELECT id FROM staffs WHERE LOWER(email) = ?)',
        [staffEmail]
      );
    }

    // Clear class coordinator reference if assigned
    if (staffName) {
      await conn.execute('UPDATE classes SET class_coordinator = NULL WHERE class_coordinator = ?', [staffName]);
      await conn.execute('UPDATE classes SET asst_coordinator = NULL WHERE asst_coordinator = ?', [staffName]);
    }

    // Delete staff record(s)
    if (staffEmail) {
      await conn.execute('DELETE FROM staffs WHERE id = ? OR (LOWER(email) = ? AND email != "")', [id, staffEmail]);
    } else {
      await conn.execute('DELETE FROM staffs WHERE id = ?', [id]);
    }

    await conn.commit();
    res.json({ success: true, message: 'Staff account deleted successfully.' });
  } catch (err) {
    await conn.rollback();
    console.error('DELETE /admin/credentials error:', err);
    res.status(500).json({ error: 'Failed to delete staff account.' });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/admin/reset-password
// Admin can reset a staff member's password
// ─────────────────────────────────────────────────────────────
router.put('/reset-password', async (req, res) => {
  try {
    const { staffId, newPassword } = req.body;
    if (!staffId || !newPassword) {
      return res.status(400).json({ error: 'staffId and newPassword are required.' });
    }

    const [staffRows] = await db.execute('SELECT email FROM staffs WHERE id = ?', [staffId]);
    const staffEmail = (staffRows[0]?.email || '').trim().toLowerCase();

    let result;
    if (staffEmail) {
      [result] = await db.execute(
        'UPDATE staffs SET password = ?, is_password_changed = 0 WHERE id = ? OR (LOWER(email) = ? AND email != "")',
        [newPassword, staffId, staffEmail]
      );
    } else {
      [result] = await db.execute(
        'UPDATE staffs SET password = ?, is_password_changed = 0 WHERE id = ?',
        [newPassword, staffId]
      );
    }

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Staff member not found.' });
    }

    res.json({ success: true, message: 'Password reset successfully.' });
  } catch (err) {
    console.error('PUT /admin/reset-password error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/admin/staff-classes
// Returns all staff members and all classes and subjects they teach / coordinate
// ─────────────────────────────────────────────────────────────
router.get('/staff-classes', async (req, res) => {
  try {
    const [staffs] = await db.query(`
      SELECT id, name, designation, department, email, employee_id, role, class_role
      FROM staffs
      ORDER BY name ASC
    `);

    const [subjects] = await db.query(`
      SELECT s.id, s.code, s.name, s.type, s.ltpc, s.total_hours, s.faculty_id,
             c.id AS class_id, c.name AS class_name, c.year_label, c.semester, c.department AS class_department
      FROM subjects s
      JOIN classes c ON c.id = s.class_id
      ORDER BY FIELD(c.year_label, 'IV', 'III', 'II', 'I'), c.name ASC, s.code ASC
    `);

    const [classes] = await db.query(`
      SELECT id, name, year_label, semester, department, class_coordinator, asst_coordinator
      FROM classes
      ORDER BY FIELD(year_label, 'IV', 'III', 'II', 'I'), name ASC
    `);

    // Unified deduplication across all departments & years
    const parent = new Map();
    staffs.forEach(s => parent.set(s.id, s.id));

    function find(x) {
      if (parent.get(x) !== x) parent.set(x, find(parent.get(x)));
      return parent.get(x);
    }

    function union(x, y) {
      const rx = find(x), ry = find(y);
      if (rx !== ry) parent.set(rx, ry);
    }

    const keyToStaff = new Map();
    staffs.forEach(s => {
      const keys = getStaffMatchingKeys(s);
      keys.forEach(k => {
        if (!keyToStaff.has(k)) {
          keyToStaff.set(k, s.id);
        } else {
          const otherId = keyToStaff.get(k);
          const otherStaff = staffs.find(x => x.id === otherId);
          const deptA = (s.department || '').toLowerCase();
          const deptB = (otherStaff?.department || '').toLowerCase();
          const deptMatch = deptA === deptB || deptA.includes('science') || deptB.includes('science');

          if (deptMatch) {
            union(s.id, otherId);
          }
        }
      });
    });

    const clusters = new Map();
    staffs.forEach(s => {
      const root = find(s.id);
      if (!clusters.has(root)) clusters.set(root, []);
      clusters.get(root).push(s);
    });

    const unifiedList = [];

    for (const members of clusters.values()) {
      // Pick primary record
      members.sort((a, b) => {
        const score = (x) => {
          let s = 0;
          if (x.role === 'admin' || x.role === 'principal' || x.role === 'vice_principal') s += 100;
          if (x.role === 'hod') s += 50;
          if (x.employee_id && x.employee_id.startsWith('NSCET-')) s += 30;
          if (x.id && x.id.startsWith('FAC')) s += 20;
          if (x.email && !x.email.includes('.it@') && !x.email.includes('.sh@') && !x.email.includes('.cse@')) s += 10;
          return s;
        };
        return score(b) - score(a);
      });

      const primary = { ...members[0] };
      const aliasIds = members.map(m => m.id);
      
      // Preserve elevated leadership and coordinator roles if any member has them
      if (members.some(m => m.role === 'admin')) primary.role = 'admin';
      else if (members.some(m => m.role === 'principal')) primary.role = 'principal';
      else if (members.some(m => m.role === 'vice_principal')) primary.role = 'vice_principal';
      else if (members.some(m => m.role === 'hod')) primary.role = 'hod';

      if (members.some(m => m.class_role)) {
        primary.class_role = members.find(m => m.class_role)?.class_role;
      }

      if (members.some(m => m.designation && m.designation !== 'Faculty')) {
        const des = members.find(m => m.designation && m.designation !== 'Faculty')?.designation;
        if (des) primary.designation = des;
      }

      unifiedList.push({
        ...primary,
        aliasIds,
        teachingSubjects: [],
        coordinatedClasses: []
      });
    }

    // Sort unified list alphabetically by name
    unifiedList.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    // Map teaching subjects across all alias IDs
    subjects.forEach(sub => {
      const match = unifiedList.find(st => 
        st.aliasIds.includes(sub.faculty_id) || 
        (sub.faculty_id && st.id === sub.faculty_id)
      );
      if (match) {
        match.teachingSubjects.push(sub);
      }
    });

    // Map coordinated classes using normalized name matching
    classes.forEach(cls => {
      const normCoord = (cls.class_coordinator || '').toLowerCase().replace(/[^a-z]/g, '');
      const normAsst = (cls.asst_coordinator || '').toLowerCase().replace(/[^a-z]/g, '');

      unifiedList.forEach(st => {
        const normName = (st.name || '').toLowerCase().replace(/^(dr|mr|mrs|ms|prof)\.?\s*/i, '').replace(/[^a-z]/g, '');
        const isCoord = normCoord && normName && (normCoord.includes(normName) || normName.includes(normCoord));
        const isAsst = normAsst && normName && (normAsst.includes(normName) || normName.includes(normAsst));

        if (isCoord || isAsst) {
          st.coordinatedClasses.push({
            id: cls.id,
            name: cls.name,
            year_label: cls.year_label,
            semester: cls.semester,
            department: cls.department,
            roleType: isCoord ? 'Class In-charge' : 'Assistant Coordinator'
          });
        }
      });
    });

    res.json(unifiedList);
  } catch (err) {
    console.error('GET /admin/staff-classes error:', err);
    res.status(500).json({ error: 'Failed to fetch staff classes.' });
  }
});

export default router;
