import express from 'express';
import db from '../db.js';
import {
  getAuthenticatedUser,
  resolveActingStaff,
  getActiveDepartmentHod,
  canonicalizeDepartment,
  getAuthoritativeSubjectDepartment,
  isClassAuthorizedForHod,
  isPGClassEntity,
  isPGSubjectEntity
} from './marks.js';
import { resolveRegulationDetails } from '../../src/utils/regulationResolver.js';

const router = express.Router();

const ELIGIBLE_SUBJECT_TYPES = new Set(['theory', 'theory cum lab', 'theory-cum-lab']);

export function isSubjectEligibleForDeclaration(subject) {
  if (!subject) return false;
  const rawType = String(subject.type || '').trim().toLowerCase();
  return ELIGIBLE_SUBJECT_TYPES.has(rawType);
}

/**
 * Evaluates IA1 or IA2 pass/fail snapshot for a single subject/class session.
 * Confirmed rule for both R-2021 and R-2025 (IA1 and IA2 independently):
 * - >= 50.00 => PASS
 * - < 50.00 (including 49.99 and 0) => FAIL
 * - 'AB' / 'A' => Absent (counted in absentCount, treated as FAIL)
 */
export function evaluateSubjectSnapshot({ subject, classObj, sessionLabel, regulation, students, attRows, sessionUpdatedAt }) {
  const attByStudent = new Map();
  for (const row of (attRows || [])) {
    attByStudent.set(String(row.student_id), row);
  }

  let enrolledCount = (students || []).length;
  let appearedCount = 0;
  let absentCount = 0;
  let notEnteredCount = 0;
  let passedCount = 0;
  let failedCount = 0;

  for (const st of (students || [])) {
    const rec = attByStudent.get(String(st.id));
    const raw = rec?.internal_exam_mark;
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      notEnteredCount++;
      failedCount++;
      continue;
    }
    const str = String(raw).trim().toUpperCase();
    if (str === 'AB' || str === 'A') {
      absentCount++;
      failedCount++;
      continue;
    }
    const score = parseFloat(str);
    appearedCount++;
    if (!Number.isNaN(score) && score >= 50.00) {
      passedCount++;
    } else {
      failedCount++;
    }
  }

  const isPG = isPGClassEntity(classObj) || isPGSubjectEntity(subject, classObj);
  const canonicalClassDept = canonicalizeDepartment(classObj?.department);
  const isFirstYear = !isPG && String(classObj?.year_label || '').trim().toUpperCase() === 'I';
  const passPercentage = enrolledCount > 0 ? Number(((passedCount / enrolledCount) * 100).toFixed(2)) : null;

  return {
    subjectId: subject.id,
    subjectCode: subject.code,
    subjectName: subject.name,
    subjectType: subject.type,
    classId: classObj.id,
    className: classObj.name,
    department: canonicalClassDept || canonicalizeDepartment(subject.department) || classObj.department || subject.department,
    owningUnit: isPG ? 'PG' : (isFirstYear ? 'FIRST_YEAR' : 'UG'),
    yearLabel: classObj.year_label || null,
    semester: classObj.semester || null,
    section: classObj.section || null,
    academicYear: classObj.academic_year || null,
    isPG,
    regulation,
    sessionLabel,
    enrolledCount,
    appearedCount,
    absentCount,
    notEnteredCount,
    passedCount,
    failedCount,
    passPercentage,
    passThreshold: 50,
    thresholdRule: 'SCORE >= 50.00 PASS; < 50.00 OR AB/A FAIL',
    sessionUpdatedAt: sessionUpdatedAt ? new Date(sessionUpdatedAt).toISOString() : null
  };
}

/**
 * Marks an active published declaration as REDECLARATION_REQUIRED when
 * its underlying marks_session is unlocked or modified.
 * Preserves snapshot_json and is_active = 1 so Principal/VP retain last approved view.
 */
export async function markPublishedSessionRedeclarationIfNeeded(conn, { subjectId, classId, sessionLabel, actorId, actorName, reason }) {
  if (!subjectId || !classId || !sessionLabel) return false;
  try {
    const [activeRows] = await conn.execute(
      `SELECT id, declaration_id, regulation, department, publication_status, snapshot_version
       FROM hod_declaration_subjects
       WHERE subject_id = ? AND class_id = ? AND session_label = ? AND is_active = 1
       LIMIT 1 FOR UPDATE`,
      [String(subjectId), String(classId), String(sessionLabel)]
    );
    if (!activeRows || activeRows.length === 0) return false;

    const active = activeRows[0];
    if (active.publication_status === 'redeclaration_required') return true;

    await conn.execute(
      `UPDATE hod_declaration_subjects
       SET publication_status = 'redeclaration_required'
       WHERE id = ?`,
      [active.id]
    );

    await conn.execute(
      `INSERT INTO hod_declaration_audit_logs
         (declaration_id, subject_id, class_id, session_label, regulation, department, actor_staff_id, actor_name, previous_status, new_status, snapshot_version, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'REDECLARATION_REQUIRED', ?, ?)`,
      [
        active.declaration_id,
        String(subjectId),
        String(classId),
        String(sessionLabel),
        active.regulation,
        active.department,
        String(actorId || 'SYSTEM'),
        String(actorName || 'System'),
        'PUBLISHED',
        active.snapshot_version || 1,
        String(reason || 'MARKS_MODIFIED')
      ]
    );
    return true;
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02') {
      return false;
    }
    throw err;
  }
}

async function resolveDeclarationActor(conn, req) {
  const authUser = getAuthenticatedUser(req);
  if (!authUser || !authUser.id) {
    const err = new Error('Authentication required.');
    err.status = 401;
    throw err;
  }
  const staff = await resolveActingStaff(conn, authUser.id, authUser.pwf);
  if (!staff) {
    const err = new Error('Unauthorized: User not found in staff registry.');
    err.status = 403;
    throw err;
  }
  const role = String(staff.role || '').toLowerCase();
  const isPrivileged = ['admin', 'principal', 'vice_principal'].includes(role);
  const deptCanonical = canonicalizeDepartment(staff.department);
  const activeHod = deptCanonical ? await getActiveDepartmentHod(conn, deptCanonical) : null;
  const isHod = Boolean(activeHod && String(staff.id) === String(activeHod.id));

  return { staff, role, isPrivileged, isHod, deptCanonical };
}

function isSubjectOwnedByHod(subject, classObj, hodDeptCanonical) {
  if (!subject || !classObj || !hodDeptCanonical) return false;
  const isPG = isPGClassEntity(classObj) || isPGSubjectEntity(subject, classObj);
  if (hodDeptCanonical === 'Science and Humanities') {
    if (isPG) return false;
    return String(classObj.year_label || '').trim().toUpperCase() === 'I' ||
      canonicalizeDepartment(classObj.department) === 'Science and Humanities';
  }
  if (isPG) {
    return isClassAuthorizedForHod(classObj, hodDeptCanonical);
  }
  const clsYear = String(classObj.year_label || '').trim().toUpperCase();
  if (clsYear === 'I') return false;
  const authSubDept = getAuthoritativeSubjectDepartment(subject, classObj);
  const clsDept = canonicalizeDepartment(classObj.department);
  return authSubDept === hodDeptCanonical || clsDept === hodDeptCanonical;
}

function validateSessionLabel(raw) {
  const s = String(raw || 'internal1').trim().toLowerCase();
  return s === 'internal2' ? 'internal2' : (s === 'internal1' ? 'internal1' : null);
}

// GET /api/declarations/eligible-subjects?sessionLabel=internal1&regulation=all|2021|2025
router.get('/eligible-subjects', async (req, res) => {
  try {
    const actor = await resolveDeclarationActor(db, req);
    if (!actor.isHod) {
      return res.status(403).json({ error: 'Forbidden: Only the active appointed HOD may manage result declarations.' });
    }

    const sessionLabel = validateSessionLabel(req.query.sessionLabel);
    if (!sessionLabel) {
      return res.status(400).json({ error: 'Invalid sessionLabel. Must be internal1 or internal2.' });
    }
    const regFilter = String(req.query.regulation || 'all').trim();

    const [rows] = await db.execute(
      `SELECT s.id, s.code, s.name, s.type, s.department AS subject_department, s.faculty_id,
              c.id AS class_id, c.name AS class_name, c.department AS class_department,
              c.year_label, c.semester, c.section, c.batch, c.academic_year,
              COALESCE(st.name, 'Unassigned') AS faculty_name,
              COALESCE(stu.student_count, 0) AS student_count,
              ms.id AS session_id, ms.status AS session_status, ms.updated_at AS session_updated_at
       FROM subjects s
       JOIN classes c ON c.id = s.class_id
       LEFT JOIN staffs st ON st.id = s.faculty_id
       LEFT JOIN (SELECT class_id, COUNT(*) AS student_count FROM students GROUP BY class_id) stu ON stu.class_id = c.id
       LEFT JOIN marks_sessions ms ON ms.id = (
         SELECT id FROM marks_sessions
         WHERE subject_id = s.id AND class_id = c.id AND session_label = ?
         ORDER BY id DESC LIMIT 1
       )
       ORDER BY c.year_label ASC, c.name ASC, s.code ASC`,
      [sessionLabel]
    );

    let activePubMap = new Map();
    try {
      const [pubs] = await db.execute(
        `SELECT subject_id, class_id, publication_status, snapshot_version, source_updated_at, snapshot_json, published_at
         FROM hod_declaration_subjects
         WHERE session_label = ? AND is_active = 1`,
        [sessionLabel]
      );
      for (const p of pubs) {
        activePubMap.set(`${p.subject_id}::${p.class_id}`, p);
      }
    } catch (err) {
      if (err.code !== 'ER_NO_SUCH_TABLE' && err.errno !== 1146 && err.sqlState !== '42S02') throw err;
    }

    const items = [];
    for (const r of rows) {
      const subjectObj = { id: r.id, code: r.code, name: r.name, type: r.type, department: r.subject_department, faculty_id: r.faculty_id };
      const classObj = { id: r.class_id, name: r.class_name, department: r.class_department, year_label: r.year_label, semester: r.semester, section: r.section, batch: r.batch, academic_year: r.academic_year };

      if (!isSubjectOwnedByHod(subjectObj, classObj, actor.deptCanonical)) continue;

      const isPG = isPGClassEntity(classObj) || isPGSubjectEntity(subjectObj, classObj);
      const regRes = resolveRegulationDetails({ classObj, subject: subjectObj, isPG });
      const regulation = regRes.regulation;
      if (regFilter !== 'all' && regulation !== regFilter) continue;

      const eligible = isSubjectEligibleForDeclaration(subjectObj) && Boolean(regulation);
      const pub = activePubMap.get(`${r.id}::${r.class_id}`);
      const isLocked = r.session_status === 'locked';

      let declarationStatus = 'NOT_ELIGIBLE';
      if (eligible) {
        if (pub) {
          declarationStatus = pub.publication_status === 'redeclaration_required'
            ? 'REDECLARATION_REQUIRED'
            : 'PUBLISHED';
        } else if (isLocked && Number(r.student_count) > 0) {
          declarationStatus = 'READY_FOR_DECLARATION';
        } else {
          declarationStatus = 'MARK_ENTRY_INCOMPLETE';
        }
      }

      let livePreview = null;
      if (eligible && r.session_id) {
        const [students] = await db.execute('SELECT id FROM students WHERE class_id = ?', [r.class_id]);
        const [attRows] = await db.execute('SELECT student_id, internal_exam_mark FROM session_attendance WHERE session_id = ?', [r.session_id]);
        livePreview = evaluateSubjectSnapshot({
          subject: subjectObj,
          classObj,
          sessionLabel,
          regulation,
          students,
          attRows,
          sessionUpdatedAt: r.session_updated_at
        });
      }

      items.push({
        subjectId: r.id,
        subjectCode: r.code,
        subjectName: r.name,
        subjectType: r.type,
        regulation: regulation || 'UNRESOLVED',
        department: actor.deptCanonical,
        classId: r.class_id,
        className: r.class_name,
        yearLabel: r.year_label,
        semester: r.semester,
        section: r.section,
        facultyId: r.faculty_id,
        facultyName: r.faculty_name,
        enrolledCount: Number(r.student_count) || 0,
        sessionId: r.session_id || null,
        sessionStatus: r.session_status || 'not_started',
        eligible,
        declarationStatus,
        snapshotVersion: pub?.snapshot_version || 0,
        publishedAt: pub?.published_at || null,
        livePreview
      });
    }

    res.json({
      success: true,
      department: actor.deptCanonical,
      sessionLabel,
      regulation: regFilter,
      items
    });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('GET /declarations/eligible-subjects error:', err);
    res.status(500).json({ error: 'Failed to load eligible subjects for declaration.' });
  }
});

// POST /api/declarations/approve
router.post('/approve', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const actor = await resolveDeclarationActor(conn, req);
    if (!actor.isHod) {
      return res.status(403).json({ error: 'Forbidden: Only the active appointed HOD may approve result declarations.' });
    }

    const sessionLabel = validateSessionLabel(req.body?.sessionLabel);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const remarks = req.body?.remarks ? String(req.body.remarks).trim() : null;

    if (!sessionLabel) {
      return res.status(400).json({ error: 'Invalid sessionLabel. Must be internal1 or internal2.' });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'Select at least one eligible locked subject to declare.' });
    }

    await conn.beginTransaction();

    const prepared = [];
    for (const item of items) {
      const subjectId = String(item?.subjectId || '').trim();
      const classId = String(item?.classId || '').trim();
      if (!subjectId || !classId) {
        await conn.rollback();
        return res.status(400).json({ error: 'Each declaration item must include subjectId and classId.' });
      }

      const [subRows] = await conn.execute('SELECT * FROM subjects WHERE id = ? LIMIT 1', [subjectId]);
      const [clsRows] = await conn.execute('SELECT * FROM classes WHERE id = ? LIMIT 1', [classId]);
      if (subRows.length === 0 || clsRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({ error: `Subject or class not found (${subjectId} / ${classId}).` });
      }
      const subject = subRows[0];
      const classObj = clsRows[0];

      if (!isSubjectOwnedByHod(subject, classObj, actor.deptCanonical)) {
        await conn.rollback();
        return res.status(403).json({ error: `Forbidden: Subject ${subject.code} does not belong to ${actor.deptCanonical}.` });
      }

      if (!isSubjectEligibleForDeclaration(subject)) {
        await conn.rollback();
        return res.status(400).json({ error: `Subject ${subject.code} (${subject.type}) is not eligible for IA result declaration.` });
      }

      const isPG = isPGClassEntity(classObj) || isPGSubjectEntity(subject, classObj);
      const regRes = resolveRegulationDetails({ classObj, subject, isPG });
      if (!regRes.regulation) {
        await conn.rollback();
        return res.status(400).json({ error: `Regulation unresolved for subject ${subject.code}.` });
      }

      const [sessRows] = await conn.execute(
        `SELECT id, status, updated_at FROM marks_sessions
         WHERE subject_id = ? AND class_id = ? AND session_label = ?
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [subjectId, classId, sessionLabel]
      );
      if (sessRows.length === 0 || sessRows[0].status !== 'locked') {
        await conn.rollback();
        return res.status(409).json({
          error: `Subject ${subject.code} (${classObj.name}) must have a locked marks session before declaration (current status: ${sessRows[0]?.status || 'not_started'}).`
        });
      }
      const session = sessRows[0];

      const [existingRows] = await conn.execute(
        `SELECT id, publication_status, snapshot_version, source_updated_at
         FROM hod_declaration_subjects
         WHERE subject_id = ? AND class_id = ? AND session_label = ? AND is_active = 1
         LIMIT 1 FOR UPDATE`,
        [subjectId, classId, sessionLabel]
      );
      const existing = existingRows[0] || null;
      if (
        existing &&
        existing.publication_status === 'published' &&
        existing.source_updated_at &&
        session.updated_at &&
        new Date(existing.source_updated_at).getTime() === new Date(session.updated_at).getTime()
      ) {
        await conn.rollback();
        return res.status(409).json({
          error: `Subject ${subject.code} (${classObj.name}) is already published for ${sessionLabel} with no changes.`
        });
      }

      const [students] = await conn.execute('SELECT id FROM students WHERE class_id = ?', [classId]);
      if (students.length === 0) {
        await conn.rollback();
        return res.status(409).json({ error: `Class ${classObj.name} has zero enrolled students.` });
      }
      const [attRows] = await conn.execute('SELECT student_id, internal_exam_mark FROM session_attendance WHERE session_id = ?', [session.id]);

      const snapshot = evaluateSubjectSnapshot({
        subject,
        classObj,
        sessionLabel,
        regulation: regRes.regulation,
        students,
        attRows,
        sessionUpdatedAt: session.updated_at
      });

      prepared.push({
        subjectId,
        classId,
        sessionId: session.id,
        sessionUpdatedAt: session.updated_at,
        regulation: regRes.regulation,
        academicYear: classObj.academic_year || 'CURRENT',
        existing,
        snapshot
      });
    }

    const headerReg = prepared[0].regulation;
    const headerAy = prepared[0].academicYear;
    const [declRes] = await conn.execute(
      `INSERT INTO hod_result_declarations
         (department, session_label, regulation, academic_year, declared_by_staff_id, declared_by_name, status, subject_count, remarks)
       VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`,
      [actor.deptCanonical, sessionLabel, headerReg, headerAy, actor.staff.id, actor.staff.name, prepared.length, remarks]
    );
    const declarationId = declRes.insertId;

    const publishedItems = [];
    for (const p of prepared) {
      const nextVersion = (p.existing?.snapshot_version || 0) + 1;
      if (p.existing) {
        await conn.execute(
          `UPDATE hod_declaration_subjects
           SET is_active = NULL, publication_status = 'superseded'
           WHERE id = ?`,
          [p.existing.id]
        );
      }

      await conn.execute(
        `INSERT INTO hod_declaration_subjects
           (declaration_id, subject_id, class_id, session_id, session_label, regulation, department, publication_status, is_active, snapshot_version, source_updated_at, snapshot_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'published', 1, ?, ?, ?)`,
        [
          declarationId,
          p.subjectId,
          p.classId,
          p.sessionId,
          sessionLabel,
          p.regulation,
          actor.deptCanonical,
          nextVersion,
          p.sessionUpdatedAt,
          JSON.stringify(p.snapshot)
        ]
      );

      await conn.execute(
        `INSERT INTO hod_declaration_audit_logs
           (declaration_id, subject_id, class_id, session_label, regulation, department, actor_staff_id, actor_name, previous_status, new_status, snapshot_version, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, ?)`,
        [
          declarationId,
          p.subjectId,
          p.classId,
          sessionLabel,
          p.regulation,
          actor.deptCanonical,
          actor.staff.id,
          actor.staff.name,
          p.existing?.publication_status === 'redeclaration_required' ? 'REDECLARATION_REQUIRED' : 'READY_FOR_DECLARATION',
          nextVersion,
          remarks || 'HOD_APPROVAL'
        ]
      );

      publishedItems.push({
        subjectId: p.subjectId,
        classId: p.classId,
        publicationStatus: 'published',
        snapshotVersion: nextVersion
      });
    }

    await conn.commit();
    res.json({
      success: true,
      declarationId,
      department: actor.deptCanonical,
      sessionLabel,
      publishedCount: publishedItems.length,
      items: publishedItems
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('POST /declarations/approve error:', err);
    res.status(500).json({ error: 'Failed to approve result declaration.' });
  } finally {
    conn.release();
  }
});

// GET /api/declarations/history?sessionLabel=internal1&subjectId=...
router.get('/history', async (req, res) => {
  try {
    const actor = await resolveDeclarationActor(db, req);
    if (!actor.isPrivileged && !actor.isHod) {
      return res.status(403).json({ error: 'Forbidden: HOD or Leadership access required.' });
    }

    const where = [];
    const params = [];
    if (!actor.isPrivileged) {
      where.push('l.department = ?');
      params.push(actor.deptCanonical);
    } else if (req.query.department && req.query.department !== 'all') {
      where.push('l.department = ?');
      params.push(canonicalizeDepartment(req.query.department) || req.query.department);
    }
    if (req.query.sessionLabel) {
      const sl = validateSessionLabel(req.query.sessionLabel);
      if (sl) {
        where.push('l.session_label = ?');
        params.push(sl);
      }
    }
    if (req.query.subjectId) {
      where.push('l.subject_id = ?');
      params.push(String(req.query.subjectId));
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    let rows = [];
    try {
      const [auditRows] = await db.execute(
        `SELECT l.*, s.code AS subject_code, s.name AS subject_name, c.name AS class_name
         FROM hod_declaration_audit_logs l
         LEFT JOIN subjects s ON s.id = l.subject_id
         LEFT JOIN classes c ON c.id = l.class_id
         ${whereSql}
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 200`,
        params
      );
      rows = auditRows;
    } catch (err) {
      if (err.code !== 'ER_NO_SUCH_TABLE' && err.errno !== 1146 && err.sqlState !== '42S02') throw err;
    }

    res.json({ success: true, logs: rows });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('GET /declarations/history error:', err);
    res.status(500).json({ error: 'Failed to load declaration audit history.' });
  }
});

// GET /api/declarations/status-summary?sessionLabel=internal1&regulation=all|2021|2025
router.get('/status-summary', async (req, res) => {
  try {
    const actor = await resolveDeclarationActor(db, req);
    if (!actor.isPrivileged) {
      return res.status(403).json({ error: 'Forbidden: Principal, Vice Principal, or Admin access required.' });
    }

    const sessionLabel = validateSessionLabel(req.query.sessionLabel) || 'internal1';
    const regFilter = String(req.query.regulation || 'all').trim();

    const [subRows] = await db.execute(
      `SELECT s.id, s.code, s.name, s.type, s.department AS subject_department,
              c.id AS class_id, c.name AS class_name, c.department AS class_department,
              c.year_label, c.semester, c.batch,
              ms.status AS session_status
       FROM subjects s
       JOIN classes c ON c.id = s.class_id
       LEFT JOIN marks_sessions ms ON ms.id = (
         SELECT id FROM marks_sessions
         WHERE subject_id = s.id AND class_id = c.id AND session_label = ?
         ORDER BY id DESC LIMIT 1
       )`,
      [sessionLabel]
    );

    const activePubMap = new Map();
    try {
      const [pubs] = await db.execute(
        `SELECT subject_id, class_id, publication_status, snapshot_version, published_at
         FROM hod_declaration_subjects
         WHERE session_label = ? AND is_active = 1`,
        [sessionLabel]
      );
      for (const p of pubs) {
        activePubMap.set(`${p.subject_id}::${p.class_id}`, p);
      }
    } catch (err) {
      if (err.code !== 'ER_NO_SUCH_TABLE' && err.errno !== 1146 && err.sqlState !== '42S02') throw err;
    }

    const deptMap = new Map();
    for (const r of subRows) {
      const subjectObj = { id: r.id, code: r.code, name: r.name, type: r.type, department: r.subject_department };
      const classObj = { id: r.class_id, name: r.class_name, department: r.class_department, year_label: r.year_label, semester: r.semester, batch: r.batch };
      if (!isSubjectEligibleForDeclaration(subjectObj)) continue;

      const isPG = isPGClassEntity(classObj) || isPGSubjectEntity(subjectObj, classObj);
      const regRes = resolveRegulationDetails({ classObj, subject: subjectObj, isPG });
      if (!regRes.regulation) continue;
      if (regFilter !== 'all' && regRes.regulation !== regFilter) continue;

      const isFirstYear = !isPG && String(r.year_label || '').trim().toUpperCase() === 'I';
      const deptKey = isFirstYear
        ? 'Science and Humanities'
        : (canonicalizeDepartment(r.class_department) || canonicalizeDepartment(r.subject_department) || r.class_department);

      if (!deptMap.has(deptKey)) {
        deptMap.set(deptKey, {
          department: deptKey,
          eligibleSubjects: 0,
          publishedSubjects: 0,
          pendingSubjects: 0,
          redeclarationRequired: 0,
          subjects: []
        });
      }
      const bucket = deptMap.get(deptKey);
      bucket.eligibleSubjects++;

      const pub = activePubMap.get(`${r.id}::${r.class_id}`);
      let status = r.session_status === 'locked' ? 'READY_FOR_DECLARATION' : 'MARK_ENTRY_INCOMPLETE';
      if (pub) {
        if (pub.publication_status === 'redeclaration_required') {
          bucket.redeclarationRequired++;
          bucket.publishedSubjects++;
          status = 'REDECLARATION_REQUIRED';
        } else {
          bucket.publishedSubjects++;
          status = 'PUBLISHED';
        }
      } else {
        bucket.pendingSubjects++;
      }

      bucket.subjects.push({
        subjectId: r.id,
        subjectCode: r.code,
        subjectName: r.name,
        classId: r.class_id,
        className: r.class_name,
        yearLabel: r.year_label,
        isPG,
        isFirstYear,
        regulation: regRes.regulation,
        sessionStatus: r.session_status || 'not_started',
        declarationStatus: status,
        snapshotVersion: pub?.snapshot_version || 0,
        publishedAt: pub?.published_at || null
      });
    }

    const departments = Array.from(deptMap.values()).map(d => ({
      ...d,
      completionPct: d.eligibleSubjects > 0 ? Number(((d.publishedSubjects / d.eligibleSubjects) * 100).toFixed(1)) : 0
    }));

    res.json({ success: true, sessionLabel, regulation: regFilter, departments });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('GET /declarations/status-summary error:', err);
    res.status(500).json({ error: 'Failed to load HOD declaration status summary.' });
  }
});

export default router;
