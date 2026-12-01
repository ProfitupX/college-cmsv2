import express from 'express';
import db from '../db.js';

const router = express.Router();

// GET /api/classes
router.get('/', async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT c.*, COUNT(s.id) AS student_count
      FROM classes c
      LEFT JOIN students s ON s.class_id = c.id
      GROUP BY c.id
      ORDER BY FIELD(c.year_label, 'IV', 'III', 'II', 'I'), c.name ASC
    `);
    res.json(rows);
  } catch (err) {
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

    // Phase 2 Decision 3: Backend Class Promotion Barrier
    // Block class promotion if any assessment cycle associated with this class is currently ACTIVE
    try {
      const semNum = parseInt(currentClass.semester, 10);
      const parityLike = (semNum % 2 !== 0) ? 'ODD_%' : 'EVEN_%';
      const [activeCycles] = await conn.execute(
        `SELECT ac.id, ac.name, ac.cycle_type, ac.status, ay.code AS ay_code
         FROM assessment_cycles ac
         JOIN academic_years ay ON ay.id = ac.academic_year_id
         WHERE ac.status = 'ACTIVE'
           AND (
             (ay.code = ? AND ac.cycle_type LIKE ?)
             OR ay.is_current = 1
           )`,
        [currentClass.academic_year || '', parityLike]
      );

      if (activeCycles.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          error: `Cannot promote class '${currentClass.name || id}': Assessment cycle '${activeCycles[0].name}' (${activeCycles[0].cycle_type}) is currently ACTIVE. Please complete or lock the active cycle before class promotion.`,
          code: 'ACTIVE_CYCLE_PROMOTION_BARRIER',
          activeCycle: activeCycles[0]
        });
      }
    } catch (cycleCheckErr) {
      const isMissing = cycleCheckErr.code === 'ER_NO_SUCH_TABLE' || cycleCheckErr.errno === 1146;
      if (!isMissing) throw cycleCheckErr;
    }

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
