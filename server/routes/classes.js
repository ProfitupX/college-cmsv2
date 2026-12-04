import express from 'express';
import db from '../db.js';
import { getAuthenticatedUser, resolveActingStaff, isStaffClassIncharge } from './marks.js';
import {
  resolveAuthoritativeHodAuthorization,
  isClassInHodScope,
  resolveStaffActiveStatus,
  resolveFacultyStaffIds
} from '../utils/hodAuthorization.js';

const router = express.Router();

// GET /api/classes
router.get('/', async (req, res) => {
  try {
    const authUser = getAuthenticatedUser(req);
    if (!authUser || !authUser.id) {
      return res.status(401).json({ error: 'Authentication required to access classes.' });
    }

    const actingStaff = await resolveActingStaff(db, authUser.id, authUser.pwf);
    if (!actingStaff) {
      return res.status(403).json({ error: 'Unauthorized: User not found in staff registry.' });
    }

    const [rows] = await db.execute(`
      SELECT c.*, COUNT(s.id) AS student_count
      FROM classes c
      LEFT JOIN students s ON s.class_id = c.id
      GROUP BY c.id
      ORDER BY FIELD(c.year_label, 'IV', 'III', 'II', 'I'), c.name ASC
    `);

    const staffRole = String(actingStaff.role || '').toLowerCase();
    if (['admin', 'principal', 'vice_principal'].includes(staffRole)) {
      return res.json(rows);
    }

    const [staffRows] = await db.execute('SELECT * FROM staffs WHERE id = ? LIMIT 1', [actingStaff.id]);
    const fullStaff = staffRows[0] || actingStaff;
    const isActive = await resolveStaffActiveStatus(db, fullStaff);
    if (!isActive) {
      return res.status(403).json({ error: 'Unauthorized: Staff account is inactive.' });
    }

    const hodAuth = await resolveAuthoritativeHodAuthorization(db, fullStaff);
    if (hodAuth.authorized) {
      const scoped = (rows || []).filter(cls => isClassInHodScope(cls, hodAuth.hodDept));
      return res.json(scoped);
    }

    const facultyIds = await resolveFacultyStaffIds(db, fullStaff);
    const facPlaceholders = facultyIds.map(() => '?').join(',');
    const [taughtRows] = facultyIds.length > 0
      ? await db.execute(
          `SELECT DISTINCT class_id FROM subjects WHERE faculty_id IN (${facPlaceholders})`,
          facultyIds
        )
      : [[]];
    const taughtClassIds = new Set((taughtRows || []).map(r => String(r.class_id)));
    const scoped = (rows || []).filter(cls =>
      taughtClassIds.has(String(cls.id)) || isStaffClassIncharge(cls, fullStaff)
    );
    res.json(scoped);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('GET /classes error:', err);
    res.status(500).json({ error: 'Failed to fetch classes.' });
  }
});

// POST /api/classes (Supports single object or array for bulk)
router.post('/', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const data = Array.isArray(req.body) ? req.body : [req.body];
    if (data.length === 0) return res.status(400).json({ error: 'No data provided.' });

    await conn.beginTransaction();
    for (const item of data) {
      const { id, name, department, semester, year_label, section, room_no, academic_year, batch, class_coordinator, asst_coordinator } = item;
      if (!id || !name) throw new Error(`ID and Name required for class ${id || 'unknown'}`);
      
      await conn.execute(
        `INSERT INTO classes (id, name, department, semester, year_label, section, room_no, academic_year, batch, class_coordinator, asst_coordinator)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE 
           name=VALUES(name), department=VALUES(department), semester=VALUES(semester), year_label=VALUES(year_label),
           section=VALUES(section), room_no=VALUES(room_no), academic_year=VALUES(academic_year), batch=VALUES(batch),
           class_coordinator=VALUES(class_coordinator), asst_coordinator=VALUES(asst_coordinator)`,
        [id, name, department || null, semester || null, year_label || null, section || null, room_no || null, academic_year || null, batch || null, class_coordinator || null, asst_coordinator || null]
      );
    }
    await conn.commit();
    res.status(201).json({ success: true, count: data.length });
  } catch (err) {
    await conn.rollback();
    console.error('POST /classes error:', err);
    res.status(400).json({ error: err.message || 'Failed to add classes.' });
  } finally {
    conn.release();
  }
});

// PUT /api/classes/:id
router.put('/:id', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const { name, department, semester, year_label, section, room_no, academic_year, batch, class_coordinator, asst_coordinator } = req.body;
    const classId = req.params.id;

    await conn.beginTransaction();

    // 1. Fetch previous coordinator
    const [prevRows] = await conn.execute('SELECT class_coordinator, asst_coordinator FROM classes WHERE id = ?', [classId]);
    const oldCoord = prevRows[0]?.class_coordinator;

    // 2. Update class record
    await conn.execute(
      `UPDATE classes SET name=?, department=?, semester=?, year_label=?, section=?, room_no=?, academic_year=?, batch=?, class_coordinator=?, asst_coordinator=?
       WHERE id = ?`,
      [name, department || null, semester || null, year_label || null, section || null, room_no || null, academic_year || null, batch || null, class_coordinator || null, asst_coordinator || null, classId]
    );

    // 3. TRANSFERRING INCLUDING THINGS for Class In-Charge:
    // If a new class coordinator was assigned, grant them 'Class Coordinator' class_role in staffs
    if (class_coordinator) {
      const [matchedStaffs] = await conn.execute(
        `SELECT id, email FROM staffs WHERE name = ? OR short_name = ? OR id = ?`,
        [class_coordinator, class_coordinator, class_coordinator]
      );
      if (matchedStaffs.length > 0) {
        const staffEmail = (matchedStaffs[0].email || '').trim().toLowerCase();
        if (staffEmail) {
          await conn.execute(
            `UPDATE staffs SET class_role = 'Class Coordinator' WHERE LOWER(email) = ? OR id = ?`,
            [staffEmail, matchedStaffs[0].id]
          );
        } else {
          await conn.execute(
            `UPDATE staffs SET class_role = 'Class Coordinator' WHERE id = ?`,
            [matchedStaffs[0].id]
          );
        }
      }
    }

    // 4. If old coordinator was changed, check if they still coordinate any other class
    if (oldCoord && oldCoord !== class_coordinator) {
      const [otherClasses] = await conn.execute(
        `SELECT COUNT(*) as count FROM classes WHERE (class_coordinator = ? OR asst_coordinator = ?) AND id != ?`,
        [oldCoord, oldCoord, classId]
      );
      if (otherClasses[0]?.count === 0) {
        // Revert class_role if not primary coordinator role
        await conn.execute(
          `UPDATE staffs SET class_role = NULL WHERE (name = ? OR short_name = ? OR id = ?) AND role != 'class_coordinator'`,
          [oldCoord, oldCoord, oldCoord]
        );
      }
    }

    await conn.commit();
    res.json({ success: true, message: 'Class and coordinator posting updated successfully.' });
  } catch (err) {
    await conn.rollback();
    console.error('PUT /classes error:', err);
    res.status(500).json({ error: 'Failed to update class.' });
  } finally {
    conn.release();
  }
});

// DELETE /api/classes/:id
router.delete('/:id', async (req, res) => {
  try {
    await db.execute('DELETE FROM classes WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /classes error:', err);
    res.status(500).json({ error: 'Failed to delete class. Make sure it has no students or subjects assigned.' });
  }
});

// POST /api/classes/:id/promote (Upgrade class to next year/semester)
router.post('/:id/promote', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const { id } = req.params;
    const { newName, newSemester, newYearLabel, mode, newClassId } = req.body;

    const [rows] = await conn.execute('SELECT * FROM classes WHERE id = ?', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Class not found.' });
    const currentClass = rows[0];

    await conn.beginTransaction();

    if (mode === 'new_class') {
      const targetId = newClassId || `CL_${Math.floor(Date.now() / 1000)}`;
      await conn.execute(
        `INSERT INTO classes (id, name, department, semester, year_label, section, room_no, academic_year, batch, class_coordinator, asst_coordinator)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          targetId,
          newName || currentClass.name,
          currentClass.department,
          newSemester || currentClass.semester,
          newYearLabel || currentClass.year_label,
          currentClass.section,
          currentClass.room_no,
          currentClass.academic_year,
          currentClass.batch,
          currentClass.class_coordinator,
          currentClass.asst_coordinator
        ]
      );

      // Move students to new class
      const [updateResult] = await conn.execute(
        'UPDATE students SET class_id = ? WHERE class_id = ?',
        [targetId, id]
      );

      await conn.commit();
      return res.json({ 
        success: true, 
        message: `Created class ${targetId} and moved ${updateResult.affectedRows} students.` 
      });
    } else {
      // In-place upgrade
      await conn.execute(
        `UPDATE classes SET name = ?, semester = ?, year_label = ? WHERE id = ?`,
        [newName || currentClass.name, newSemester || currentClass.semester, newYearLabel || currentClass.year_label, id]
      );
      await conn.commit();
      return res.json({ success: true, message: 'Class promoted successfully in-place!' });
    }
  } catch (err) {
    await conn.rollback();
    console.error('POST /classes/:id/promote error:', err);
    res.status(500).json({ error: err.message || 'Failed to promote class.' });
  } finally {
    conn.release();
  }
});

export default router;
