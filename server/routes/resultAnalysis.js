import express from 'express';
import db from '../db.js';
import {
  getAuthenticatedUser,
  resolveActingStaff,
  canonicalizeDepartment,
  isPGClassEntity
} from './marks.js';
import { isEligibleTheorySubject } from './stats.js';
import { resolveActiveAcademicCycle } from './settings.js';
import {
  resolveAuthoritativeHodAuthorization,
  isClassInHodScope,
  resolveStaffActiveStatus
} from '../utils/hodAuthorization.js';
import { isStaffClassIncharge } from '../utils/coordinatorMatch.js';
import { getPGProgrammeByClass } from '../../src/utils/academicProgrammes.js';
import { resolveRegulationDetails } from '../../src/utils/regulationResolver.js';

const router = express.Router();

export const PASS_THRESHOLD = 50;

function isMissingTableError(err) {
  return err?.code === 'ER_NO_SUCH_TABLE' || err?.errno === 1146 || err?.sqlState === '42S02';
}

function normalizeYearLabel(yearLabel) {
  const raw = String(yearLabel || '').trim().toUpperCase();
  if (raw === '1') return 'I';
  if (raw === '2') return 'II';
  if (raw === '3') return 'III';
  if (raw === '4') return 'IV';
  return raw || 'UNKNOWN';
}

function resolveClassMetadata(cls) {
  const isPG = isPGClassEntity(cls);
  const pgProg = isPG ? getPGProgrammeByClass(cls) : null;
  const programme = isPG ? (pgProg?.code || 'PG') : 'UG';
  const yearLabel = normalizeYearLabel(cls.year_label);
  const isFirstYear = !isPG && yearLabel === 'I';
  const owningDepartment = isFirstYear
    ? 'Science and Humanities'
    : (canonicalizeDepartment(cls.department) || cls.department || 'Unknown');

  const regInfo = resolveRegulationDetails({
    classObj: cls,
    batch: cls.batch,
    isPG,
    allowClientFallback: false
  });
  const regulation = regInfo.regulation || (yearLabel === 'III' || yearLabel === 'IV' ? '2021' : '2025');

  return {
    isPG,
    programme,
    programmeGroup: isPG ? 'PG' : 'UG',
    yearLabel,
    isFirstYear,
    owningDepartment,
    regulation,
    regulationStatus: regInfo.status
  };
}

async function resolveHodContext(req) {
  const authUser = getAuthenticatedUser(req);
  if (!authUser || !authUser.id) {
    const err = new Error('Authentication required.');
    err.status = 401;
    throw err;
  }

  const staff = await resolveActingStaff(db, authUser.id, authUser.pwf);
  if (!staff) {
    const err = new Error('Unauthorized: Staff record not found.');
    err.status = 403;
    throw err;
  }

  const [rows] = await db.execute('SELECT * FROM staffs WHERE id = ? LIMIT 1', [staff.id]);
  const fullStaff = rows[0] || staff;

  const isActive = await resolveStaffActiveStatus(db, fullStaff);
  if (!isActive) {
    const err = new Error('Forbidden: Staff account is inactive.');
    err.status = 403;
    throw err;
  }

  const hodAuth = await resolveAuthoritativeHodAuthorization(db, fullStaff);
  if (!hodAuth.authorized) {
    const err = new Error('Forbidden: Active authoritative HOD appointment required.');
    err.status = 403;
    throw err;
  }

  return {
    staff: fullStaff,
    hodDept: hodAuth.hodDept
  };
}

async function resolvePrivilegedContext(req) {
  const authUser = getAuthenticatedUser(req);
  if (!authUser || !authUser.id) {
    const err = new Error('Authentication required.');
    err.status = 401;
    throw err;
  }

  const staff = await resolveActingStaff(db, authUser.id, authUser.pwf);
  if (!staff) {
    const err = new Error('Unauthorized: Staff record not found.');
    err.status = 403;
    throw err;
  }

  const role = String(staff.role || '').trim().toLowerCase();
  if (!['admin', 'principal', 'vice_principal'].includes(role)) {
    const err = new Error('Forbidden: Principal, Vice Principal, or Admin privileges required.');
    err.status = 403;
    throw err;
  }

  return { staff, role };
}

async function resolveClassInchargeContext(req) {
  const authUser = getAuthenticatedUser(req);
  if (!authUser || !authUser.id) {
    const err = new Error('Authentication required.');
    err.status = 401;
    throw err;
  }

  const staff = await resolveActingStaff(db, authUser.id, authUser.pwf);
  if (!staff) {
    const err = new Error('Unauthorized: Staff record not found.');
    err.status = 403;
    throw err;
  }

  const [rows] = await db.execute('SELECT * FROM staffs WHERE id = ? LIMIT 1', [staff.id]);
  const fullStaff = rows[0] || staff;

  const isActive = await resolveStaffActiveStatus(db, fullStaff);
  if (!isActive) {
    const err = new Error('Forbidden: Staff account is inactive.');
    err.status = 403;
    throw err;
  }

  return { staff: fullStaff };
}

async function safeGetActiveCycle() {
  try {
    return await resolveActiveAcademicCycle(db);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { configured: false, code: 'SCHEMA_NOT_INSTALLED' };
    }
    return { configured: false, code: 'CYCLE_ERROR', error: err.message };
  }
}

function emptyMetrics() {
  return {
    appeared: 0,
    passed: 0,
    failed: 0,
    absent: 0,
    notEntered: 0,
    sessionNotCreated: 0,
    totalSlots: 0,
    passPercentage: null
  };
}

function finalizeMetrics(m) {
  return {
    ...m,
    passPercentage: m.appeared > 0 ? Number(((m.passed / m.appeared) * 100).toFixed(2)) : null
  };
}

function mergeMetrics(target, add) {
  target.appeared += add.appeared;
  target.passed += add.passed;
  target.failed += add.failed;
  target.absent += add.absent;
  target.notEntered += add.notEntered;
  target.sessionNotCreated += add.sessionNotCreated;
  target.totalSlots += add.totalSlots;
}

function buildComparison(ia1, ia2) {
  const passPctDelta =
    ia1.passPercentage !== null && ia2.passPercentage !== null
      ? Number((ia2.passPercentage - ia1.passPercentage).toFixed(2))
      : null;
  return {
    passPctDelta,
    appearedDelta: ia2.appeared - ia1.appeared,
    passedDelta: ia2.passed - ia1.passed
  };
}

function resolveClassAcademicYearScope({ cls, clsSem, activeCycle, headerByScope, filterAcademicYear }) {
  const activeAY = String(activeCycle?.academicYear || '').trim();
  const classNativeAY = String(cls?.academic_year || '').trim();

  if (filterAcademicYear && filterAcademicYear !== 'all') {
    const hasFilterHeader = headerByScope.has(`${filterAcademicYear}::${clsSem}::${cls.id}`);
    const matchesClassNative = classNativeAY === filterAcademicYear;
    const matchesActiveCycle = activeAY === filterAcademicYear;
    if (!hasFilterHeader && !matchesClassNative && !matchesActiveCycle) {
      return { included: false, effectiveAY: filterAcademicYear };
    }
    return { included: true, effectiveAY: filterAcademicYear };
  }

  if (activeAY && headerByScope.has(`${activeAY}::${clsSem}::${cls.id}`)) {
    return { included: true, effectiveAY: activeAY };
  }
  if (classNativeAY) {
    return { included: true, effectiveAY: classNativeAY };
  }
  return { included: true, effectiveAY: activeAY };
}

/**
 * Evaluates IA1 or IA2 using ONLY session_attendance.internal_exam_mark.
 * Threshold: >= 50 PASS; < 50 FAIL.
 * Keeps Absent, Not Entered, and Session Not Created separate from Failed.
 * Pass % = Passed / Appeared * 100.
 */
export function evaluateAssessmentFromExamMarks({
  studentIds,
  selectedSubjectIds,
  sessionBySubjectMap,
  attendanceBySessionStudentMap
}) {
  const m = emptyMetrics();
  if (!selectedSubjectIds.length || !studentIds.length) {
    return finalizeMetrics(m);
  }

  for (const subjectId of selectedSubjectIds) {
    const sess = sessionBySubjectMap.get(String(subjectId));
    if (!sess) {
      m.sessionNotCreated += studentIds.length;
      m.totalSlots += studentIds.length;
      continue;
    }

    for (const studentId of studentIds) {
      m.totalSlots++;
      const key = `${sess.id}::${studentId}`;
      const raw = attendanceBySessionStudentMap.get(key);

      if (raw === null || raw === undefined || String(raw).trim() === '') {
        m.notEntered++;
        continue;
      }

      const str = String(raw).trim().toUpperCase();
      if (str === 'AB' || str === 'A') {
        m.absent++;
        continue;
      }

      const score = Number.parseFloat(str);
      if (Number.isNaN(score)) {
        m.notEntered++;
        continue;
      }

      m.appeared++;
      if (score >= PASS_THRESHOLD) {
        m.passed++;
      } else {
        m.failed++;
      }
    }
  }

  return finalizeMetrics(m);
}

// ─────────────────────────────────────────────────────────────
// GET /api/result-analysis/hod-selection
// Returns in-scope classes, eligible theory/theory-cum-lab subjects,
// and saved selection status (CONFIGURED vs SELECTION_PENDING).
// ─────────────────────────────────────────────────────────────
router.get('/hod-selection', async (req, res) => {
  try {
    const { hodDept } = await resolveHodContext(req);
    const activeCycle = await safeGetActiveCycle();

    const filterAcademicYear = String(req.query.academicYear || '').trim();
    const filterRegulation = String(req.query.regulation || '').trim();
    const filterProgramme = String(req.query.programme || '').trim().toUpperCase();
    const filterYearLabel = String(req.query.yearLabel || '').trim().toUpperCase();
    const filterSemester = req.query.semester ? Number.parseInt(req.query.semester, 10) : null;
    const filterClassId = String(req.query.classId || '').trim();

    const [allClasses] = await db.execute(
      'SELECT id, name, department, year_label, semester, section, academic_year, batch FROM classes ORDER BY department, year_label, semester, section, name'
    );

    const scopedClasses = (allClasses || []).filter(cls => isClassInHodScope(cls, hodDept));
    const classIds = scopedClasses.map(c => c.id);

    let allSubjects = [];
    if (classIds.length > 0) {
      const ph = classIds.map(() => '?').join(',');
      const [subRows] = await db.execute(
        `SELECT id, code, name, acronym, type, department, semester, class_id FROM subjects WHERE class_id IN (${ph}) ORDER BY code, name`,
        classIds
      );
      allSubjects = subRows || [];
    }

    let savedHeaders = [];
    let savedSubjectRows = [];
    let schemaReady = true;
    try {
      const [hdrRows] = await db.execute(
        'SELECT id, academic_year, department, class_id, regulation, programme, year_label, semester, selected_by_staff_id, selected_at FROM ia_result_analysis_selection_headers WHERE department = ?',
        [hodDept]
      );
      savedHeaders = hdrRows || [];
      if (savedHeaders.length > 0) {
        const hdrIds = savedHeaders.map(h => h.id);
        const ph = hdrIds.map(() => '?').join(',');
        const [dtlRows] = await db.execute(
          `SELECT header_id, subject_id, is_selected FROM ia_result_analysis_selection_subjects WHERE header_id IN (${ph}) AND is_selected = 1`,
          hdrIds
        );
        savedSubjectRows = dtlRows || [];
      }
    } catch (err) {
      if (isMissingTableError(err)) {
        schemaReady = false;
      } else {
        throw err;
      }
    }

    const subjectsByHeader = new Map();
    for (const row of savedSubjectRows) {
      if (!subjectsByHeader.has(row.header_id)) subjectsByHeader.set(row.header_id, new Set());
      subjectsByHeader.get(row.header_id).add(String(row.subject_id));
    }

    const headerByScope = new Map();
    const academicYearsSet = new Set();
    if (activeCycle.academicYear) academicYearsSet.add(String(activeCycle.academicYear).trim());
    for (const h of savedHeaders) {
      headerByScope.set(`${h.academic_year}::${h.semester}::${h.class_id}`, h);
      if (h.academic_year) academicYearsSet.add(String(h.academic_year).trim());
    }

    const regulationsSet = new Set();
    const programmesSet = new Set();
    const yearsSet = new Set();
    const semestersSet = new Set();

    const enrichedClasses = [];

    for (const cls of scopedClasses) {
      const meta = resolveClassMetadata(cls);
      const clsSemester = Number.parseInt(cls.semester, 10) || 1;
      if (cls.academic_year) academicYearsSet.add(String(cls.academic_year).trim());

      const ayScope = resolveClassAcademicYearScope({
        cls,
        clsSem: clsSemester,
        activeCycle,
        headerByScope,
        filterAcademicYear
      });

      regulationsSet.add(meta.regulation);
      programmesSet.add(meta.programmeGroup);
      yearsSet.add(meta.yearLabel);
      semestersSet.add(clsSemester);

      if (!ayScope.included) continue;
      if (filterRegulation && filterRegulation !== 'all' && meta.regulation !== filterRegulation) continue;
      if (filterProgramme && filterProgramme !== 'ALL' && meta.programmeGroup !== filterProgramme && meta.programme.toUpperCase() !== filterProgramme) continue;
      if (filterYearLabel && filterYearLabel !== 'ALL' && meta.yearLabel !== filterYearLabel) continue;
      if (filterSemester && !Number.isNaN(filterSemester) && clsSemester !== filterSemester) continue;
      if (filterClassId && filterClassId !== 'all' && cls.id !== filterClassId) continue;

      const effectiveAY = ayScope.effectiveAY;
      const header = headerByScope.get(`${effectiveAY}::${clsSemester}::${cls.id}`) || null;
      const selectedSet = header ? (subjectsByHeader.get(header.id) || new Set()) : new Set();

      const eligibleSubjects = allSubjects
        .filter(s => String(s.class_id) === String(cls.id) && isEligibleTheorySubject(s))
        .map(s => ({
          id: s.id,
          code: s.code,
          name: s.name,
          acronym: s.acronym || null,
          type: s.type,
          semester: s.semester,
          selected: selectedSet.has(String(s.id))
        }));

      enrichedClasses.push({
        classId: cls.id,
        className: cls.name,
        department: meta.owningDepartment,
        programme: meta.programme,
        programmeGroup: meta.programmeGroup,
        yearLabel: meta.yearLabel,
        semester: clsSemester,
        section: cls.section || 'A',
        academicYear: effectiveAY,
        regulation: meta.regulation,
        selectionStatus: header ? 'CONFIGURED' : 'SELECTION_PENDING',
        selectedAt: header?.selected_at || null,
        selectedSubjectIds: Array.from(selectedSet),
        selectedSubjectCount: selectedSet.size,
        eligibleSubjects
      });
    }

    res.json({
      success: true,
      schemaReady,
      hodDepartment: hodDept,
      activeCycle,
      availableFilters: {
        academicYears: Array.from(academicYearsSet).sort(),
        regulations: Array.from(regulationsSet).sort(),
        programmes: Array.from(programmesSet).sort(),
        years: Array.from(yearsSet),
        semesters: Array.from(semestersSet).sort((a, b) => a - b)
      },
      classes: enrichedClasses
    });
  } catch (err) {
    console.error('GET /api/result-analysis/hod-selection error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to load HOD subject selection.' });
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/result-analysis/hod-selection
// HOD-only write endpoint to persist subject selection for a class.
// Saving [] creates/retains the selection header with 0 detail rows,
// distinguishing an explicit empty selection from Selection Pending.
// ─────────────────────────────────────────────────────────────
router.put('/hod-selection', async (req, res) => {
  let conn;
  try {
    const { staff, hodDept } = await resolveHodContext(req);
    const { classId, academicYear, semester, selectedSubjectIds } = req.body || {};

    if (!classId || typeof classId !== 'string') {
      return res.status(400).json({ error: 'classId is required.' });
    }
    if (!Array.isArray(selectedSubjectIds)) {
      return res.status(400).json({ error: 'selectedSubjectIds must be an array.' });
    }

    const [clsRows] = await db.execute(
      'SELECT id, name, department, year_label, semester, section, academic_year, batch FROM classes WHERE id = ? LIMIT 1',
      [classId]
    );
    if (clsRows.length === 0) {
      return res.status(404).json({ error: 'Class not found.' });
    }
    const cls = clsRows[0];

    if (!isClassInHodScope(cls, hodDept)) {
      return res.status(403).json({
        error: `Forbidden: Class '${cls.name}' is outside the authorized HOD scope for '${hodDept}'.`
      });
    }

    const activeCycle = await safeGetActiveCycle();
    const resolvedAY = String(academicYear || cls.academic_year || activeCycle.academicYear || '').trim();
    const resolvedSem = Number.parseInt(semester ?? cls.semester, 10);
    if (!resolvedAY) {
      return res.status(400).json({ error: 'academicYear is required.' });
    }
    if (Number.isNaN(resolvedSem) || resolvedSem < 1 || resolvedSem > 12) {
      return res.status(400).json({ error: 'Valid semester is required.' });
    }

    // Validate semester against the selected class's authoritative semester
    if (cls.semester !== null && cls.semester !== undefined && resolvedSem !== Number(cls.semester)) {
      return res.status(400).json({
        error: `Semester '${resolvedSem}' does not match class '${cls.name}' authoritative semester (${cls.semester}).`
      });
    }

    // Validate academicYear against permitted academic-year configuration
    // Fail safely (never fail open) if authoritative academic-year configuration is unavailable.
    const permittedAcademicYears = new Set();
    if (activeCycle.academicYear) permittedAcademicYears.add(String(activeCycle.academicYear).trim());
    if (cls.academic_year) permittedAcademicYears.add(String(cls.academic_year).trim());
    try {
      const [ayRows] = await db.execute('SELECT code FROM academic_years');
      for (const r of (ayRows || [])) {
        if (r?.code) permittedAcademicYears.add(String(r.code).trim());
      }
    } catch (ayErr) {
      if (!isMissingTableError(ayErr)) throw ayErr;
    }

    if (permittedAcademicYears.size === 0) {
      return res.status(503).json({
        error: 'Authoritative academic-year configuration is unavailable. Configure academic_years or class academic_year before saving selection.',
        code: 'ACADEMIC_YEAR_CONFIG_UNAVAILABLE'
      });
    }

    if (!permittedAcademicYears.has(resolvedAY)) {
      return res.status(400).json({
        error: `Academic year '${resolvedAY}' is not a valid configured academic year for class '${cls.name}'.`
      });
    }

    const uniqueSubjectIds = Array.from(new Set(selectedSubjectIds.map(id => String(id).trim()).filter(Boolean)));

    const [classSubjects] = await db.execute(
      'SELECT id, code, name, type, class_id FROM subjects WHERE class_id = ?',
      [cls.id]
    );
    const eligibleMap = new Map();
    for (const sub of (classSubjects || [])) {
      if (isEligibleTheorySubject(sub)) {
        eligibleMap.set(String(sub.id), sub);
      }
    }

    for (const subId of uniqueSubjectIds) {
      if (!eligibleMap.has(subId)) {
        return res.status(400).json({
          error: `Subject '${subId}' is either not assigned to class '${cls.name}' or is not an eligible Theory / Theory-cum-Lab subject.`
        });
      }
    }

    const meta = resolveClassMetadata(cls);

    conn = await db.getConnection();
    await conn.beginTransaction();

    await conn.execute(
      `INSERT INTO ia_result_analysis_selection_headers
        (academic_year, department, class_id, regulation, programme, year_label, semester, selected_by_staff_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        department = VALUES(department),
        regulation = VALUES(regulation),
        programme = VALUES(programme),
        year_label = VALUES(year_label),
        selected_by_staff_id = VALUES(selected_by_staff_id),
        selected_at = CURRENT_TIMESTAMP`,
      [
        resolvedAY,
        hodDept,
        cls.id,
        meta.regulation,
        meta.programmeGroup,
        meta.yearLabel,
        resolvedSem,
        staff.id
      ]
    );

    const [hdrRows] = await conn.execute(
      'SELECT id, selected_at FROM ia_result_analysis_selection_headers WHERE academic_year = ? AND semester = ? AND class_id = ? LIMIT 1',
      [resolvedAY, resolvedSem, cls.id]
    );
    const headerId = hdrRows[0].id;

    await conn.execute(
      'DELETE FROM ia_result_analysis_selection_subjects WHERE header_id = ?',
      [headerId]
    );

    for (const subId of uniqueSubjectIds) {
      await conn.execute(
        'INSERT INTO ia_result_analysis_selection_subjects (header_id, subject_id, is_selected) VALUES (?, ?, 1)',
        [headerId, subId]
      );
    }

    await conn.commit();

    res.json({
      success: true,
      classId: cls.id,
      className: cls.name,
      academicYear: resolvedAY,
      semester: resolvedSem,
      selectionStatus: 'CONFIGURED',
      selectedSubjectCount: uniqueSubjectIds.length,
      selectedSubjectIds: uniqueSubjectIds,
      selectedAt: hdrRows[0].selected_at
    });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch (_) { /* ignore */ }
    }
    if (isMissingTableError(err)) {
      return res.status(503).json({
        error: 'Result analysis selection tables are not installed. Run the database migration first.',
        code: 'SCHEMA_NOT_INSTALLED'
      });
    }
    console.error('PUT /api/result-analysis/hod-selection error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to save HOD subject selection.' });
  } finally {
    if (conn) conn.release();
  }
});

async function computeScopedResultAnalysis({
  classesToAnalyze,
  activeCycle,
  filterAcademicYear = '',
  filterRegulation = 'all',
  filterDepartment = 'all',
  filterYearLabel = 'ALL',
  filterSemester = null
}) {
  const classIds = (classesToAnalyze || []).map(c => c.id);
  const studentsByClass = new Map();
  if (classIds.length > 0) {
    const [studentRows] = await db.execute('SELECT id, class_id FROM students');
    for (const st of (studentRows || [])) {
      const cid = String(st.class_id);
      if (!studentsByClass.has(cid)) studentsByClass.set(cid, []);
      studentsByClass.get(cid).push(String(st.id));
    }
  }

  let savedHeaders = [];
  let savedSubjectRows = [];
  let schemaReady = true;
  try {
    const [hdrRows] = await db.execute(
      'SELECT id, academic_year, department, class_id, regulation, programme, year_label, semester, selected_at FROM ia_result_analysis_selection_headers'
    );
    savedHeaders = hdrRows || [];
    if (savedHeaders.length > 0) {
      const hdrIds = savedHeaders.map(h => h.id);
      const ph = hdrIds.map(() => '?').join(',');
      const [dtlRows] = await db.execute(
        `SELECT header_id, subject_id FROM ia_result_analysis_selection_subjects WHERE header_id IN (${ph}) AND is_selected = 1`,
        hdrIds
      );
      savedSubjectRows = dtlRows || [];
    }
  } catch (err) {
    if (isMissingTableError(err)) {
      schemaReady = false;
    } else {
      throw err;
    }
  }

  const subjectsByHeader = new Map();
  for (const row of savedSubjectRows) {
    const hid = row.header_id;
    if (!subjectsByHeader.has(hid)) subjectsByHeader.set(hid, []);
    subjectsByHeader.get(hid).push(String(row.subject_id));
  }

  const headerByScope = new Map();
  const academicYearsSet = new Set();
  if (activeCycle?.academicYear) academicYearsSet.add(String(activeCycle.academicYear).trim());
  for (const h of savedHeaders) {
    headerByScope.set(`${h.academic_year}::${h.semester}::${h.class_id}`, h);
    if (h.academic_year) academicYearsSet.add(String(h.academic_year).trim());
  }

  const [sessionRows] = await db.execute(
    `SELECT id, class_id, subject_id, session_label
     FROM marks_sessions
     WHERE LOWER(session_label) IN ('internal1', 'internal2')
     ORDER BY id ASC`
  );

  const sessionIds = (sessionRows || []).map(s => s.id);
  const attendanceBySessionStudentMap = new Map();
  if (sessionIds.length > 0) {
    const ph = sessionIds.map(() => '?').join(',');
    const [attRows] = await db.execute(
      `SELECT session_id, student_id, internal_exam_mark
       FROM session_attendance
       WHERE session_id IN (${ph})`,
      sessionIds
    );
    for (const r of (attRows || [])) {
      attendanceBySessionStudentMap.set(`${r.session_id}::${r.student_id}`, r.internal_exam_mark);
    }
  }

  const sessionsByClassMode = new Map();
  for (const s of (sessionRows || [])) {
    const mode = String(s.session_label || '').trim().toLowerCase();
    const key = `${s.class_id}::${mode}`;
    if (!sessionsByClassMode.has(key)) sessionsByClassMode.set(key, new Map());
    sessionsByClassMode.get(key).set(String(s.subject_id), s);
  }

  const overallIa1 = emptyMetrics();
  const overallIa2 = emptyMetrics();
  let totalClasses = 0;
  let configuredClasses = 0;
  let emptyConfiguredClasses = 0;
  let selectionPendingClasses = 0;

  const yearBuckets = new Map();
  const deptBuckets = new Map();
  const hodStatusBuckets = new Map();
  const classWise = [];

  for (const cls of (classesToAnalyze || [])) {
    const meta = resolveClassMetadata(cls);
    const clsSem = Number.parseInt(cls.semester, 10) || 1;
    if (cls.academic_year) academicYearsSet.add(String(cls.academic_year).trim());

    const ayScope = resolveClassAcademicYearScope({
      cls,
      clsSem,
      activeCycle,
      headerByScope,
      filterAcademicYear
    });

    if (!ayScope.included) continue;
    if (filterRegulation !== 'all' && meta.regulation !== filterRegulation) continue;
    if (filterDepartment !== 'all' && canonicalizeDepartment(filterDepartment) !== meta.owningDepartment && filterDepartment !== meta.owningDepartment) continue;
    if (filterYearLabel !== 'ALL' && meta.yearLabel !== filterYearLabel) continue;
    if (filterSemester && !Number.isNaN(filterSemester) && clsSem !== filterSemester) continue;

    totalClasses++;
    const effectiveAY = ayScope.effectiveAY;
    const header = headerByScope.get(`${effectiveAY}::${clsSem}::${cls.id}`) || null;
    const selectedSubjectIds = header ? (subjectsByHeader.get(header.id) || []) : [];

    let selectionStatus = 'SELECTION_PENDING';
    if (header) {
      configuredClasses++;
      if (selectedSubjectIds.length === 0) {
        emptyConfiguredClasses++;
        selectionStatus = 'CONFIGURED_EMPTY';
      } else {
        selectionStatus = 'CONFIGURED';
      }
    } else {
      selectionPendingClasses++;
    }

    const studentIds = studentsByClass.get(String(cls.id)) || [];
    const ia1SessMap = sessionsByClassMode.get(`${cls.id}::internal1`) || new Map();
    const ia2SessMap = sessionsByClassMode.get(`${cls.id}::internal2`) || new Map();

    const ia1 = selectionStatus === 'CONFIGURED'
      ? evaluateAssessmentFromExamMarks({
          studentIds,
          selectedSubjectIds,
          sessionBySubjectMap: ia1SessMap,
          attendanceBySessionStudentMap
        })
      : emptyMetrics();

    const ia2 = selectionStatus === 'CONFIGURED'
      ? evaluateAssessmentFromExamMarks({
          studentIds,
          selectedSubjectIds,
          sessionBySubjectMap: ia2SessMap,
          attendanceBySessionStudentMap
        })
      : emptyMetrics();

    if (selectionStatus === 'CONFIGURED') {
      mergeMetrics(overallIa1, ia1);
      mergeMetrics(overallIa2, ia2);
    }

    const yearBucketKey = meta.isPG ? 'PG' : meta.yearLabel;
    if (!yearBuckets.has(yearBucketKey)) {
      yearBuckets.set(yearBucketKey, {
        yearKey: yearBucketKey,
        label: meta.isPG ? 'PG Programmes' : (yearBucketKey === 'I' ? 'First Year (UG)' : `Year ${yearBucketKey} (UG)`),
        totalClasses: 0,
        configuredClasses: 0,
        selectionPendingClasses: 0,
        ia1: emptyMetrics(),
        ia2: emptyMetrics()
      });
    }
    const yb = yearBuckets.get(yearBucketKey);
    yb.totalClasses++;
    if (header) yb.configuredClasses++;
    else yb.selectionPendingClasses++;
    if (selectionStatus === 'CONFIGURED') {
      mergeMetrics(yb.ia1, ia1);
      mergeMetrics(yb.ia2, ia2);
    }

    const deptKey = meta.owningDepartment;
    if (!deptBuckets.has(deptKey)) {
      deptBuckets.set(deptKey, {
        department: deptKey,
        totalClasses: 0,
        configuredClasses: 0,
        emptyConfiguredClasses: 0,
        selectionPendingClasses: 0,
        ia1: emptyMetrics(),
        ia2: emptyMetrics()
      });
    }
    const dbkt = deptBuckets.get(deptKey);
    dbkt.totalClasses++;
    if (header) {
      dbkt.configuredClasses++;
      if (selectedSubjectIds.length === 0) dbkt.emptyConfiguredClasses++;
    } else {
      dbkt.selectionPendingClasses++;
    }
    if (selectionStatus === 'CONFIGURED') {
      mergeMetrics(dbkt.ia1, ia1);
      mergeMetrics(dbkt.ia2, ia2);
    }

    if (!hodStatusBuckets.has(deptKey)) {
      hodStatusBuckets.set(deptKey, {
        department: deptKey,
        totalClasses: 0,
        configuredClasses: 0,
        emptyConfiguredClasses: 0,
        selectionPendingClasses: 0
      });
    }
    const hsb = hodStatusBuckets.get(deptKey);
    hsb.totalClasses++;
    if (header) {
      hsb.configuredClasses++;
      if (selectedSubjectIds.length === 0) hsb.emptyConfiguredClasses++;
    } else {
      hsb.selectionPendingClasses++;
    }

    classWise.push({
      classId: cls.id,
      className: cls.name,
      department: meta.owningDepartment,
      programme: meta.programme,
      programmeGroup: meta.programmeGroup,
      yearLabel: meta.yearLabel,
      semester: clsSem,
      section: cls.section || 'A',
      academicYear: effectiveAY,
      regulation: meta.regulation,
      enrolledStudents: studentIds.length,
      selectedSubjectCount: selectedSubjectIds.length,
      selectionStatus,
      selectedAt: header?.selected_at || null,
      ia1,
      ia2,
      comparison: buildComparison(ia1, ia2)
    });
  }

  const finalOverallIa1 = finalizeMetrics(overallIa1);
  const finalOverallIa2 = finalizeMetrics(overallIa2);

  const YEAR_ORDER = { I: 1, II: 2, III: 3, IV: 4, PG: 5 };
  const yearWise = Array.from(yearBuckets.values())
    .sort((a, b) => (YEAR_ORDER[a.yearKey] || 99) - (YEAR_ORDER[b.yearKey] || 99))
    .map(yb => {
      const ia1 = finalizeMetrics(yb.ia1);
      const ia2 = finalizeMetrics(yb.ia2);
      return { ...yb, ia1, ia2, comparison: buildComparison(ia1, ia2) };
    });

  const departmentWise = Array.from(deptBuckets.values())
    .sort((a, b) => a.department.localeCompare(b.department))
    .map(dbkt => {
      const ia1 = finalizeMetrics(dbkt.ia1);
      const ia2 = finalizeMetrics(dbkt.ia2);
      return { ...dbkt, ia1, ia2, comparison: buildComparison(ia1, ia2) };
    });

  const hodSelectionStatus = Array.from(hodStatusBuckets.values())
    .sort((a, b) => a.department.localeCompare(b.department))
    .map(h => ({
      ...h,
      status: h.selectionPendingClasses === 0 && h.totalClasses > 0
        ? 'COMPLETED'
        : (h.configuredClasses > 0 ? 'PARTIAL' : 'SELECTION_PENDING')
    }));

  return {
    schemaReady,
    passThreshold: PASS_THRESHOLD,
    activeCycle,
    availableAcademicYears: Array.from(academicYearsSet).sort(),
    overall: {
      totalClasses,
      configuredClasses,
      emptyConfiguredClasses,
      selectionPendingClasses,
      ia1: finalOverallIa1,
      ia2: finalOverallIa2,
      comparison: buildComparison(finalOverallIa1, finalOverallIa2)
    },
    yearWise,
    departmentWise,
    classWise,
    hodSelectionStatus
  };
}

// ─────────────────────────────────────────────────────────────
// GET /api/result-analysis/principal-summary
// Aggregate-only IA1 & IA2 analysis for Principal / VP / Admin
// driven strictly by saved HOD subject selections and internal_exam_mark.
// ─────────────────────────────────────────────────────────────
router.get('/principal-summary', async (req, res) => {
  try {
    await resolvePrivilegedContext(req);
    const activeCycle = await safeGetActiveCycle();

    const [allClasses] = await db.execute(
      'SELECT id, name, department, year_label, semester, section, academic_year, batch FROM classes ORDER BY department, year_label, semester, section, name'
    );

    const analysis = await computeScopedResultAnalysis({
      classesToAnalyze: allClasses,
      activeCycle,
      filterAcademicYear: String(req.query.academicYear || '').trim(),
      filterRegulation: String(req.query.regulation || 'all').trim(),
      filterDepartment: String(req.query.department || 'all').trim(),
      filterYearLabel: String(req.query.yearLabel || 'all').trim().toUpperCase(),
      filterSemester: req.query.semester ? Number.parseInt(req.query.semester, 10) : null
    });

    res.json({
      success: true,
      scope: 'COLLEGE',
      countBasis: 'STUDENT_SUBJECT_RECORDS',
      schemaReady: analysis.schemaReady,
      passThreshold: analysis.passThreshold,
      activeCycle: analysis.activeCycle,
      availableAcademicYears: analysis.availableAcademicYears,
      collegeOverall: analysis.overall,
      yearWise: analysis.yearWise,
      departmentWise: analysis.departmentWise,
      classWise: analysis.classWise,
      hodSelectionStatus: analysis.hodSelectionStatus
    });
  } catch (err) {
    console.error('GET /api/result-analysis/principal-summary error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to compute IA1 & IA2 result analysis.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/result-analysis/hod-summary
// Department-scoped aggregate IA1 & IA2 analysis for an active,
// authoritatively appointed HOD using isClassInHodScope().
// ─────────────────────────────────────────────────────────────
router.get('/hod-summary', async (req, res) => {
  try {
    const { hodDept } = await resolveHodContext(req);
    const requestedDept = String(req.query.department || '').trim();
    if (requestedDept && requestedDept.toLowerCase() !== 'all') {
      const reqCanonical = canonicalizeDepartment(requestedDept) || requestedDept;
      if (reqCanonical !== hodDept) {
        return res.status(403).json({
          error: `Forbidden: HOD of '${hodDept}' cannot access analysis for '${requestedDept}'.`
        });
      }
    }

    const activeCycle = await safeGetActiveCycle();
    const [allClasses] = await db.execute(
      'SELECT id, name, department, year_label, semester, section, academic_year, batch FROM classes ORDER BY department, year_label, semester, section, name'
    );
    const scopedClasses = (allClasses || []).filter(cls => isClassInHodScope(cls, hodDept));

    const analysis = await computeScopedResultAnalysis({
      classesToAnalyze: scopedClasses,
      activeCycle,
      filterAcademicYear: String(req.query.academicYear || '').trim(),
      filterRegulation: String(req.query.regulation || 'all').trim(),
      filterDepartment: 'all',
      filterYearLabel: String(req.query.yearLabel || 'all').trim().toUpperCase(),
      filterSemester: req.query.semester ? Number.parseInt(req.query.semester, 10) : null
    });

    res.json({
      success: true,
      scope: 'DEPARTMENT',
      countBasis: 'STUDENT_SUBJECT_RECORDS',
      hodDepartment: hodDept,
      schemaReady: analysis.schemaReady,
      passThreshold: analysis.passThreshold,
      activeCycle: analysis.activeCycle,
      availableAcademicYears: analysis.availableAcademicYears,
      departmentOverall: analysis.overall,
      yearWise: analysis.yearWise,
      classWise: analysis.classWise
    });
  } catch (err) {
    console.error('GET /api/result-analysis/hod-summary error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to compute HOD IA1 & IA2 result analysis.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/result-analysis/class-incharge-summary
// Class-scoped aggregate IA1 & IA2 analysis for an active Class Incharge
// verified via isStaffClassIncharge(cls, staff).
// ─────────────────────────────────────────────────────────────
router.get('/class-incharge-summary', async (req, res) => {
  try {
    const { staff } = await resolveClassInchargeContext(req);
    const activeCycle = await safeGetActiveCycle();

    const [allClasses] = await db.execute(
      'SELECT id, name, department, year_label, semester, section, academic_year, batch, class_coordinator, asst_coordinator FROM classes ORDER BY department, year_label, semester, section, name'
    );
    const [allStaffs] = await db.execute('SELECT id, name FROM staffs');
    const assignedClasses = (allClasses || []).filter(cls => isStaffClassIncharge(cls, staff, { allStaffs }));

    if (assignedClasses.length === 0) {
      return res.status(403).json({
        error: 'Forbidden: No active class in-charge assignment found for this staff account.'
      });
    }

    const requestedClassId = String(req.query.classId || '').trim();
    if (requestedClassId && requestedClassId !== 'all') {
      const isAssigned = assignedClasses.some(c => String(c.id) === requestedClassId);
      if (!isAssigned) {
        return res.status(403).json({
          error: `Forbidden: Class '${requestedClassId}' is not assigned to this Class In-charge.`
        });
      }
    }

    const targetClasses = (requestedClassId && requestedClassId !== 'all')
      ? assignedClasses.filter(c => String(c.id) === requestedClassId)
      : assignedClasses;

    const analysis = await computeScopedResultAnalysis({
      classesToAnalyze: targetClasses,
      activeCycle,
      filterAcademicYear: String(req.query.academicYear || '').trim(),
      filterRegulation: String(req.query.regulation || 'all').trim(),
      filterDepartment: 'all',
      filterYearLabel: 'ALL',
      filterSemester: req.query.semester ? Number.parseInt(req.query.semester, 10) : null
    });

    res.json({
      success: true,
      scope: 'CLASS_INCHARGE',
      countBasis: 'STUDENT_SUBJECT_RECORDS',
      assignedClassIds: assignedClasses.map(c => c.id),
      schemaReady: analysis.schemaReady,
      passThreshold: analysis.passThreshold,
      activeCycle: analysis.activeCycle,
      availableAcademicYears: analysis.availableAcademicYears,
      overall: analysis.overall,
      classWise: analysis.classWise
    });
  } catch (err) {
    console.error('GET /api/result-analysis/class-incharge-summary error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to compute Class In-charge IA1 & IA2 result analysis.' });
  }
});

export default router;
