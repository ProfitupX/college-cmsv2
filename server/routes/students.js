import express from 'express';
import db from '../db.js';
import { verifyAuthToken } from './auth.js';
import {
  canonicalizeDepartment,
  resolveActingStaff,
  getActiveDepartmentHod,
  getAuthoritativeSubjectDepartment,
  isClassAuthorizedForHod,
  isPGClassEntity,
  resolveClassOwningDepartment
} from './marks.js';
import { getPGProgrammeByClass } from '../../src/utils/academicProgrammes.js';
import { resolveRegulationDetails } from '../../src/utils/regulationResolver.js';
import {
  resolveHodNominalStrengthAuthorization,
  normalizeClassId
} from '../utils/studentStrength.js';

export { isClassAuthorizedForHod };

const router = express.Router();

/**
 * Canonicalizes a person's name or coordinator field by:
 * 1. Stripping verified, explicit designation suffixes found in production
 *    (e.g. ',TF/Eng', ', AP/Phy', ' TF/Maths', ', AP/Tamil', ' AP/Chem').
 * 2. Removing leading honorific titles (Mr, Mrs, Ms, Dr, Prof).
 * 3. Normalizing case, and stripping non-alphanumeric punctuation and spaces.
 * Strictly accepts only valid strings and returns an alphanumeric string.
 * Unknown designation suffixes and arbitrary words are NOT stripped.
 */
function canonicalizePersonName(rawName) {
  if (!rawName || typeof rawName !== 'string') return '';
  let trimmed = rawName.trim();
  if (!trimmed) return '';

  // Explicit allowlist of verified production designation suffixes
  trimmed = trimmed.replace(/(?:,\s*|\s+)(?:tf\/eng|ap\/phy|tf\/maths|ap\/tamil|ap\/chem)$/i, '').trim();
  if (!trimmed) return '';

  return trimmed
    .toLowerCase()
    .replace(/^(dr|mrs|mr|ms|prof)\.?\s*/i, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Checks if a faculty staff member is the verified coordinator or assistant coordinator
 * of the target class using classes.class_coordinator and classes.asst_coordinator.
 * Uses strict equality on canonical title-stripped names and exact staff IDs.
 * Does NOT use substring matching, partial matching or fuzzy matching.
 */
function isFacultyClassCoordinator(targetClass, staff) {
  if (!targetClass || !staff) return false;

  const staffId = (staff.id && typeof staff.id === 'string') ? staff.id.trim().toLowerCase() : '';
  const staffNameCanonical = canonicalizePersonName(staff.name);
  const staffShortCanonical = canonicalizePersonName(staff.short_name);

  const checkMatch = (rawCoord) => {
    if (!rawCoord || typeof rawCoord !== 'string') return false;
    const cleanCoord = rawCoord.trim();
    if (!cleanCoord) return false;

    // 1. Exact Staff ID match (only where the stored coordinator field actually contains a staff ID)
    if (staffId && cleanCoord.toLowerCase() === staffId) return true;

    const coordCanonical = canonicalizePersonName(cleanCoord);
    if (!coordCanonical) return false;

    // 2. Exact Title-Stripped Canonical Name Match against staff.name
    if (staffNameCanonical && coordCanonical === staffNameCanonical) return true;

    // 3. Exact Title-Stripped Canonical Name Match against staff.short_name
    if (staffShortCanonical && coordCanonical === staffShortCanonical) return true;

    return false;
  };

  return checkMatch(targetClass.class_coordinator) || checkMatch(targetClass.asst_coordinator);
}

// ─────────────────────────────────────────────────────────────
// Mandatory Authentication Middleware for all /api/students routes
// ─────────────────────────────────────────────────────────────
router.use(async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Authentication required: Missing Bearer token.'
    });
  }

  const token = authHeader.slice(7).trim();
  const verified = verifyAuthToken(token);
  if (!verified || !verified.id) {
    return res.status(401).json({
      error: 'Authentication required: Invalid or expired token.'
    });
  }

  // Enforce server-side staff lookup and password-fingerprint (pwf) validation
  let staff;
  try {
    staff = await resolveActingStaff(db, verified.id, verified.pwf);
  } catch (authErr) {
    return res.status(authErr.status || 401).json({
      error: authErr.message || 'Authentication required: Token fingerprint invalid.'
    });
  }
  if (!staff) {
    return res.status(403).json({
      error: 'Unauthorized: User not found in staff registry.'
    });
  }

  req.actingStaff = staff;
  req.authUser = {
    ...verified,
    id: staff.id,
    role: staff.role,
    department: staff.department,
    name: staff.name
  };
  next();
});

// ─────────────────────────────────────────────────────────────
// GET /api/students
// Query params: classId (optional for admin/leadership, required for hod/faculty), subjectId (optional)
// ─────────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { classId, subjectId } = req.query;
    const authUser = req.authUser;
    const userRole = (authUser.role || '').toLowerCase();

    const cleanClassId = classId && typeof classId === 'string'
      ? classId.trim()
      : (classId ? String(classId).trim() : '');

    // 1. Unscoped Global Roster (without classId)
    if (!cleanClassId) {
      if (['admin', 'principal', 'vice_principal'].includes(userRole)) {
        const [rows] = await db.execute(
          'SELECT id, s_no, roll_no, name, class_id FROM students ORDER BY s_no ASC'
        );
        return res.json(rows);
      }

      return res.status(403).json({
        error: 'Access denied: A valid class ID is required.'
      });
    }

    // 2. Administrative and Leadership Scoped Access
    if (['admin', 'principal', 'vice_principal'].includes(userRole)) {
      const [rows] = await db.execute(
        'SELECT id, s_no, roll_no, name, class_id FROM students WHERE class_id = ? ORDER BY s_no ASC',
        [cleanClassId]
      );
      return res.json(rows);
    }

    // 3. Target Class Existence Check for HOD and Faculty/Staff
    const [classRows] = await db.execute(
      'SELECT id, name, department, year_label, class_coordinator, asst_coordinator FROM classes WHERE id = ? LIMIT 1',
      [cleanClassId]
    );
    if (classRows.length === 0) {
      return res.status(403).json({
        error: 'Access denied: The requested class does not exist or has an invalid mapping.'
      });
    }
    const targetClass = classRows[0];

    // Resolve staff record and authoritative active HOD appointment
    const [staffRows] = await db.execute(
      'SELECT id, name, short_name, class_role, department FROM staffs WHERE id = ? LIMIT 1',
      [authUser.id]
    );
    const staffRecord = staffRows[0] || null;
    const hodDept = staffRecord?.department || '';
    const hodCanonical = canonicalizeDepartment(hodDept);
    const activeDeptHod = hodCanonical ? await getActiveDepartmentHod(db, hodCanonical) : null;
    const isAppointedHod = Boolean(staffRecord && activeDeptHod && String(staffRecord.id) === String(activeDeptHod.id));

    // 4. Department HOD Authorization (Appointment-based; terminated HODs fall through to faculty scope)
    if (isAppointedHod) {
      let isAuthorized = false;
      const isCoordinator = isFacultyClassCoordinator(targetClass, staffRecord);

      if (subjectId) {
        const cleanSubjectId = typeof subjectId === 'string' ? subjectId.trim() : String(subjectId).trim();
        let [subRows] = await db.execute(
          'SELECT id, code, name, department, class_id, faculty_id FROM subjects WHERE id = ? LIMIT 1',
          [cleanSubjectId]
        );
        if (subRows.length === 0) {
          [subRows] = await db.execute(
            'SELECT id, code, name, department, class_id, faculty_id FROM subjects WHERE code = ? AND class_id = ? LIMIT 1',
            [cleanSubjectId, cleanClassId]
          );
        }
        if (subRows.length === 0) {
          return res.status(403).json({
            error: 'Access denied: Invalid or unmapped subject.'
          });
        }

        const sub = subRows[0];

        // Require subject.class_id to be present and exactly equal to requested classId
        if (!sub.class_id || String(sub.class_id) !== String(cleanClassId)) {
          return res.status(403).json({
            error: 'Access denied: Subject does not belong to the requested class or has no valid class mapping.'
          });
        }

        // 4a. Assigned faculty authorization (HOD assigned to teach this subject in this class)
        if (sub.faculty_id && String(sub.faculty_id) === String(authUser.id)) {
          isAuthorized = true;
        }

        // 4b. Class coordinator authority
        if (!isAuthorized && isCoordinator) {
          isAuthorized = true;
        }

        // 4c. Subject HOD or Class HOD authority
        if (!isAuthorized) {
          // Subject HOD authorization (using established marks.js department resolution)
          if (hodCanonical) {
            const authDept = getAuthoritativeSubjectDepartment(sub, targetClass);
            if (authDept && authDept === hodCanonical) {
              isAuthorized = true;
            }
          }

          // Class HOD authorization (using standardized PG programme owning department mapping)
          if (!isAuthorized && isClassAuthorizedForHod(targetClass, hodDept)) {
            isAuthorized = true;
          }

          if (!isAuthorized) {
            return res.status(403).json({
              error: "Access denied: You do not have permission to view students from another department's academic programme."
            });
          }
        }
      } else {
        // Fallback when subjectId is not provided:
        // Check class-level HOD authority, coordinator assignment, or assigned teaching subjects
        if (isClassAuthorizedForHod(targetClass, hodDept)) {
          isAuthorized = true;
        }

        if (!isAuthorized && isCoordinator) {
          isAuthorized = true;
        }

        if (!isAuthorized) {
          const [assignedSubs] = await db.execute(
            'SELECT id FROM subjects WHERE class_id = ? AND faculty_id = ? LIMIT 1',
            [cleanClassId, authUser.id]
          );
          if (assignedSubs.length > 0) {
            isAuthorized = true;
          }
        }

        if (!isAuthorized) {
          return res.status(403).json({
            error: "Access denied: You do not have permission to view students from another department's academic programme."
          });
        }
      }

      // If authorized as HOD, fetch students
      const [rows] = await db.execute(
        'SELECT id, s_no, roll_no, name, class_id FROM students WHERE class_id = ? ORDER BY s_no ASC',
        [cleanClassId]
      );
      return res.json(rows);
    }

    // 5. Faculty, Staff, Class Coordinator, and Terminated/Non-Appointed HOD Scoped Authorization
    if (userRole === 'faculty' || userRole === 'staff' || userRole === 'class_coordinator' || userRole === 'hod') {
      if (!staffRecord) {
        return res.status(403).json({
          error: 'Access denied: Staff member not found in staff registry.'
        });
      }
      const isCoordinator = isFacultyClassCoordinator(targetClass, staffRecord);

      if (subjectId) {
        const cleanSubjectId = typeof subjectId === 'string' ? subjectId.trim() : String(subjectId).trim();
        let [subRows] = await db.execute(
          'SELECT id, code, name, department, class_id, faculty_id FROM subjects WHERE id = ? LIMIT 1',
          [cleanSubjectId]
        );
        if (subRows.length === 0) {
          [subRows] = await db.execute(
            'SELECT id, code, name, department, class_id, faculty_id FROM subjects WHERE code = ? AND class_id = ? LIMIT 1',
            [cleanSubjectId, cleanClassId]
          );
        }
        if (subRows.length === 0) {
          return res.status(403).json({
            error: 'Access denied: Invalid or unmapped subject.'
          });
        }

        const sub = subRows[0];

        // Require subject.class_id to be present and exactly equal to requested classId
        if (!sub.class_id || String(sub.class_id) !== String(cleanClassId)) {
          return res.status(403).json({
            error: 'Access denied: Subject does not belong to the requested class or has no valid class mapping.'
          });
        }

        const isAssigned = sub.faculty_id && String(sub.faculty_id) === String(authUser.id);
        if (!isAssigned && !isCoordinator) {
          return res.status(403).json({
            error: 'Access denied: You are not assigned to this subject and are not the class coordinator.'
          });
        }
      } else {
        // When subjectId is omitted: permit only verified coordinator or faculty with assigned subject(s) in this class
        if (!isCoordinator) {
          const [assignedSubs] = await db.execute(
            'SELECT id FROM subjects WHERE class_id = ? AND faculty_id = ? LIMIT 1',
            [cleanClassId, authUser.id]
          );
          if (assignedSubs.length === 0) {
            return res.status(403).json({
              error: 'Access denied: You do not coordinate this class and have no assigned subjects in it.'
            });
          }
        }
      }

      // If authorized as Faculty/Staff, fetch students
      const [rows] = await db.execute(
        'SELECT id, s_no, roll_no, name, class_id FROM students WHERE class_id = ? ORDER BY s_no ASC',
        [cleanClassId]
      );
      return res.json(rows);
    }

    // 6. Unknown / Unsupported Roles
    return res.status(403).json({
      error: 'Access denied: Unsupported or unrecognized user role.'
    });

  } catch (err) {
    console.error('GET /students error:', err);
    res.status(500).json({ error: 'Failed to fetch students.' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/students
// Admin only
// ─────────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  if ((req.authUser?.role || '').toLowerCase() !== 'admin') {
    return res.status(403).json({ error: 'Access denied: Admin role required to create students.' });
  }

  const conn = await db.getConnection();
  try {
    const data = Array.isArray(req.body) ? req.body : [req.body];
    if (data.length === 0) return res.status(400).json({ error: 'No data provided.' });

    await conn.beginTransaction();
    for (const item of data) {
      let { id, s_no, roll_no, name, class_id } = item;
      
      // Auto-generate ID if missing
      if (!id && roll_no) {
        id = `ST_${roll_no}`;
      }

      if (!id || !roll_no || !name || !class_id) {
        throw new Error(`Missing required fields for student ${name || roll_no || 'unknown'}. Please check your CSV columns (id, s_no, roll_no, name, class_id).`);
      }
      
      try {
        await conn.execute(
          `INSERT INTO students (id, s_no, roll_no, name, class_id)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE 
             s_no=VALUES(s_no), roll_no=VALUES(roll_no), name=VALUES(name), class_id=VALUES(class_id)`,
          [id, s_no || 0, roll_no, name, class_id]
        );
      } catch (dbErr) {
        if (dbErr.code === 'ER_NO_REFERENCED_ROW_2' && dbErr.message.includes('class_id')) {
          throw new Error(`Invalid class_id "${class_id}" for student ${name}. Please use correct Class ID (e.g., CL_CSE_III).`);
        }
        throw dbErr;
      }
    }
    await conn.commit();
    res.status(201).json({ success: true, count: data.length });
  } catch (err) {
    await conn.rollback();
    console.error('POST /students error:', err);
    res.status(400).json({ error: err.message || 'Failed to add students.' });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/students/:id
// Admin only
// ─────────────────────────────────────────────────────────────
router.put('/:id', async (req, res) => {
  if ((req.authUser?.role || '').toLowerCase() !== 'admin') {
    return res.status(403).json({ error: 'Access denied: Admin role required to update students.' });
  }

  try {
    const { s_no, roll_no, name, class_id } = req.body;
    await db.execute(
      `UPDATE students SET s_no=?, roll_no=?, name=?, class_id=? WHERE id = ?`,
      [s_no || 0, roll_no, name, class_id, req.params.id]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('PUT /students error:', err);
    res.status(500).json({ error: 'Failed to update student.' });
  }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/students/:id
// Admin only
// ─────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res) => {
  if ((req.authUser?.role || '').toLowerCase() !== 'admin') {
    return res.status(403).json({ error: 'Access denied: Admin role required to delete students.' });
  }

  try {
    await db.execute('DELETE FROM students WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /students error:', err);
    res.status(500).json({ error: 'Failed to delete student. They may have existing marks.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/students/nominal-roll
// Role-scoped Nominal Roll Details (Principal, Vice Principal, Admin, Active HOD)
// ─────────────────────────────────────────────────────────────
router.get('/nominal-roll', async (req, res) => {
  try {
    const authUser = req.authUser;
    const userRole = String(authUser?.role || '').toLowerCase();
    const isPrivileged = ['admin', 'principal', 'vice_principal'].includes(userRole);

    let isAppointedHod = false;
    let hodDept = '';
    let hodCanonical = null;
    if (!isPrivileged) {
      const [staffRows] = await db.execute(
        'SELECT * FROM staffs WHERE id = ? LIMIT 1',
        [authUser.id]
      );
      const staffRecord = staffRows[0] || null;
      const hodAuth = await resolveHodNominalStrengthAuthorization(db, staffRecord);
      isAppointedHod = hodAuth.authorized;
      hodDept = hodAuth.hodDept;
      hodCanonical = hodAuth.hodCanonical;

      if (!isAppointedHod) {
        return res.status(403).json({
          error: 'Access denied: Nominal Roll Details is restricted to Principal, Vice Principal, Admin, and active HODs.'
        });
      }
    }

    const reqDept = req.query.department ? String(req.query.department).trim() : 'all';
    const reqClassId = req.query.classId ? String(req.query.classId).trim() : 'all';
    const reqAy = req.query.academicYear ? String(req.query.academicYear).trim() : 'all';
    const reqLevel = req.query.level ? String(req.query.level).trim().toLowerCase() : 'all';
    const reqProg = req.query.programme ? String(req.query.programme).trim() : 'all';
    const reqYear = req.query.yearLabel ? String(req.query.yearLabel).trim().toUpperCase() : 'all';
    const reqSem = req.query.semester ? String(req.query.semester).trim() : 'all';
    const reqSearch = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    if (!isPrivileged && reqDept && reqDept !== 'all') {
      const reqDeptCan = canonicalizeDepartment(reqDept);
      if (!reqDeptCan || reqDeptCan !== hodCanonical) {
        return res.status(403).json({
          error: `Access denied: You may only view nominal rolls for ${hodCanonical || hodDept}.`
        });
      }
    }

    const [allClasses] = await db.execute(
      `SELECT id, name, department, year_label, semester, section, academic_year, batch
       FROM classes
       ORDER BY FIELD(year_label, 'I', 'II', 'III', 'IV'), name ASC`
    );

    const authorizedClasses = (allClasses || []).filter(cls => {
      if (isPrivileged) return true;
      return isClassAuthorizedForHod(cls, hodDept);
    });

    if (!isPrivileged && reqClassId && reqClassId !== 'all') {
      const hasClass = authorizedClasses.some(c => String(c.id) === reqClassId);
      if (!hasClass) {
        return res.status(403).json({
          error: 'Access denied: Requested class does not belong to your authorized department.'
        });
      }
    }

    const enrichedClasses = authorizedClasses.map(cls => {
      const isPG = isPGClassEntity(cls);
      const pgProg = isPG ? getPGProgrammeByClass(cls) : null;
      const regRes = resolveRegulationDetails({ classObj: cls, isPG });
      const owningDept = resolveClassOwningDepartment(cls) || canonicalizeDepartment(cls.department) || cls.department;
      const programmeName = isPG
        ? (pgProg?.name || cls.name)
        : (owningDept === 'Science and Humanities' ? `First Year UG (${cls.name})` : `B.E./B.Tech. ${owningDept}`);
      return {
        ...cls,
        isPG,
        programmeCode: pgProg?.code || (isPG ? 'PG' : 'UG'),
        programmeName,
        owningDepartment: owningDept,
        regulation: regRes.regulation || null
      };
    });

    const filteredClasses = enrichedClasses.filter(cls => {
      if (isPrivileged && reqDept !== 'all') {
        const reqDeptCan = canonicalizeDepartment(reqDept) || reqDept;
        if (cls.owningDepartment !== reqDeptCan && cls.department !== reqDept) return false;
      }
      if (reqClassId !== 'all' && String(cls.id) !== reqClassId) return false;
      if (reqAy !== 'all' && String(cls.academic_year || '') !== reqAy) return false;
      if (reqLevel === 'ug' && cls.isPG) return false;
      if (reqLevel === 'pg' && !cls.isPG) return false;
      if (reqProg !== 'all' && cls.programmeCode !== reqProg && cls.programmeName !== reqProg) return false;
      if (reqYear !== 'all' && String(cls.year_label || '').toUpperCase() !== reqYear) return false;
      if (reqSem !== 'all' && String(cls.semester || '') !== reqSem) return false;
      return true;
    });

    let studentsList = [];
    let unmatchedClassCount = 0;
    const unmatchedClassIds = new Set();
    if (filteredClasses.length > 0) {
      const classIds = filteredClasses.map(c => c.id);
      const placeholders = classIds.map(() => '?').join(',');
      let hasGenderColumn = false;
      try {
        const [genderCols] = await db.execute("SHOW COLUMNS FROM students LIKE 'gender'");
        hasGenderColumn = Array.isArray(genderCols) && genderCols.length > 0;
      } catch {
        hasGenderColumn = false;
      }
      const studentSelectCols = hasGenderColumn
        ? 'id, s_no, roll_no, name, gender, class_id'
        : 'id, s_no, roll_no, name, class_id';
      const [rawStudents] = await db.execute(
        `SELECT ${studentSelectCols}
         FROM students
         WHERE class_id IN (${placeholders})
         ORDER BY class_id ASC, s_no ASC, roll_no ASC`,
        classIds
      );
      const clsById = new Map(filteredClasses.map(c => [normalizeClassId(c.id), c]));
      studentsList = (rawStudents || []).map(st => {
        const cls = clsById.get(normalizeClassId(st.class_id));
        if (!cls) {
          unmatchedClassCount += 1;
          const rawCid = String(st.class_id || '').trim();
          if (rawCid) unmatchedClassIds.add(rawCid);
          return null;
        }
        const rawGender = st.gender !== undefined && st.gender !== null ? String(st.gender).trim() : '';
        return {
          id: st.id,
          sNo: st.s_no,
          registerNumber: st.roll_no || '',
          name: st.name || '',
          gender: rawGender || 'Not Available',
          classId: cls.id,
          className: cls.name,
          department: cls.owningDepartment,
          programme: cls.programmeName,
          programmeCode: cls.programmeCode,
          isPG: cls.isPG,
          regulation: cls.regulation,
          academicYear: cls.academic_year || null,
          yearOfStudy: cls.year_label || null,
          semester: cls.semester || null,
          section: cls.section || null
        };
      }).filter(Boolean).filter(st => {
        if (!reqSearch) return true;
        return (
          st.name.toLowerCase().includes(reqSearch) ||
          st.registerNumber.toLowerCase().includes(reqSearch)
        );
      });
    }
    if (unmatchedClassCount > 0) {
      console.warn(
        `[NominalRoll Diagnostics] ${unmatchedClassCount} student record(s) had unmatched class_id(s): ${Array.from(unmatchedClassIds).join(', ')}`
      );
    }

    const ugStudents = studentsList.filter(s => !s.isPG);
    const pgStudents = studentsList.filter(s => s.isPG);

    const groupCount = (list, keyFn) => {
      const map = new Map();
      for (const s of list) {
        const k = keyFn(s);
        map.set(k, (map.get(k) || 0) + 1);
      }
      return Array.from(map.entries()).map(([label, count]) => ({ label, count }));
    };

    res.json({
      success: true,
      scope: isPrivileged ? 'COLLEGE_WIDE' : 'DEPARTMENT_SCOPED',
      authorizedDepartment: isPrivileged ? null : hodCanonical,
      students: studentsList,
      ugNominalRoll: ugStudents,
      pgNominalRoll: pgStudents,
      classes: filteredClasses,
      filterOptions: {
        academicYears: [...new Set(enrichedClasses.map(c => c.academic_year).filter(Boolean))],
        departments: [...new Set(enrichedClasses.map(c => c.owningDepartment).filter(Boolean))],
        programmes: [...new Set(enrichedClasses.map(c => c.programmeName).filter(Boolean))],
        years: [...new Set(enrichedClasses.map(c => c.year_label).filter(Boolean))],
        semesters: [...new Set(enrichedClasses.map(c => c.semester).filter(Boolean))].sort((a, b) => a - b)
      },
      strengthSummary: {
        total: studentsList.length,
        ugTotal: ugStudents.length,
        pgTotal: pgStudents.length,
        byDepartment: groupCount(studentsList, s => s.department || 'Unassigned'),
        byProgramme: groupCount(studentsList, s => s.programme || 'Unassigned'),
        byYear: groupCount(studentsList, s => `${s.isPG ? 'PG ' : 'UG '}Year ${s.yearOfStudy || '?'}`),
        byClass: groupCount(studentsList, s => s.className || s.classId)
      },
      diagnostics: {
        unmatchedClassCount,
        unmatchedClassIds: Array.from(unmatchedClassIds)
      }
    });
  } catch (err) {
    console.error('GET /students/nominal-roll error:', err);
    res.status(500).json({ error: 'Failed to load nominal roll details.' });
  }
});

export default router;
