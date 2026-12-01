import express from 'express';
import db from '../db.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { verifyAuthToken } from './auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

// ─────────────────────────────────────────────────────────────
// GET /api/settings/active-cycle
// Resolve the active academic year and assessment cycles without hardcoded fallbacks
// ─────────────────────────────────────────────────────────────
router.get('/active-cycle', async (req, res) => {
  try {
    // 1. Authenticate caller (valid session or HMAC-SHA256 Bearer token)
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required to access academic cycle configuration.' });
    }

    // 2. Query active academic year
    const [ayRows] = await db.execute(
      'SELECT id, code, is_current FROM academic_years WHERE is_current = 1 LIMIT 1'
    );
    if (ayRows.length === 0) {
      return res.json({
        configured: false,
        code: 'NO_ACTIVE_ACADEMIC_YEAR',
        error: 'No active academic year is currently designated (is_current = 1).'
      });
    }
    const activeAY = ayRows[0];

    // 3. Query assessment cycles for the active academic year
    const [cycleRows] = await db.execute(
      'SELECT id, academic_year_id, name, cycle_type, status, marks_entry_deadline, reopening_starts_at, reopening_expires_at FROM assessment_cycles WHERE academic_year_id = ? ORDER BY id ASC',
      [activeAY.id]
    );

    if (cycleRows.length === 0) {
      return res.json({
        configured: false,
        code: 'NO_CYCLES_CONFIGURED',
        academicYear: activeAY.code,
        academicYearId: activeAY.id,
        error: `No assessment cycles configured for Academic Year '${activeAY.code}'.`,
        cycles: []
      });
    }

    // Helper to evaluate if a cycle is currently active in read-only mode
    // (Considers custom reopening window start/expiry without mutating database)
    const isCycleActive = (c) => {
      if (c.status !== 'ACTIVE') return false;
      const now = Date.now();
      if (c.reopening_starts_at && new Date(c.reopening_starts_at).getTime() > now) {
        return false;
      }
      if (c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= now) {
        return false;
      }
      return true;
    };

    // 4. Resolve semester parity without guessing or assuming ODD
    const oddCycles = cycleRows.filter(c => c.cycle_type.startsWith('ODD_'));
    const evenCycles = cycleRows.filter(c => c.cycle_type.startsWith('EVEN_'));

    const oddActive = oddCycles.some(isCycleActive);
    const evenActive = evenCycles.some(isCycleActive);

    let resolvedSemester = null;
    let resolvedCycleList = null;

    if (oddActive && evenActive) {
      return res.json({
        configured: false,
        code: 'AMBIGUOUS_SEMESTER_STATE',
        academicYear: activeAY.code,
        academicYearId: activeAY.id,
        error: 'Conflicting cycle states: both ODD and EVEN semester cycles are marked ACTIVE simultaneously.',
        cycles: cycleRows.map(c => ({
          ...c,
          isEffectiveActive: isCycleActive(c),
          isReopenExpired: Boolean(c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= Date.now())
        }))
      });
    } else if (oddActive && !evenActive) {
      resolvedSemester = 'ODD SEM';
      resolvedCycleList = oddCycles;
    } else if (evenActive && !oddActive) {
      resolvedSemester = 'EVEN SEM';
      resolvedCycleList = evenCycles;
    } else {
      // Neither semester has an ACTIVE cycle. Never assume ODD or EVEN from planned cycle existence.
      return res.json({
        configured: false,
        code: 'SEMESTER_UNRESOLVED',
        academicYear: activeAY.code,
        academicYearId: activeAY.id,
        error: `No assessment cycle is currently ACTIVE in Academic Year '${activeAY.code}'. Active semester cannot be determined without an active cycle.`,
        cycles: cycleRows.map(c => ({
          ...c,
          isEffectiveActive: isCycleActive(c),
          isReopenExpired: Boolean(c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= Date.now())
        }))
      });
    }

    // 5. Extract IA1 and IA2 for the resolved semester
    const prefix = resolvedSemester === 'ODD SEM' ? 'ODD' : 'EVEN';
    const ia1 = resolvedCycleList.find(c => c.cycle_type === `${prefix}_INTERNAL_1`) || null;
    const ia2 = resolvedCycleList.find(c => c.cycle_type === `${prefix}_INTERNAL_2`) || null;

    if (!ia1 && !ia2) {
      return res.json({
        configured: false,
        code: 'NO_INTERNAL_CYCLES_CONFIGURED',
        academicYear: activeAY.code,
        academicYearId: activeAY.id,
        semester: resolvedSemester,
        error: `No Internal Assessment cycles found for ${resolvedSemester} in Academic Year '${activeAY.code}'.`,
        cycles: cycleRows.map(c => ({
          ...c,
          isEffectiveActive: isCycleActive(c),
          isReopenExpired: Boolean(c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= Date.now())
        }))
      });
    }

    const activeCyclesInResolved = resolvedCycleList.filter(isCycleActive);
    const activeCycleObj = activeCyclesInResolved[0] || ia1 || ia2;
    const assessmentCycleName = activeCyclesInResolved.length > 0
      ? activeCyclesInResolved.map(c => c.name).join(', ')
      : (activeCycleObj?.name || null);

    res.json({
      configured: true,
      academicYear: activeAY.code,
      academicYearId: activeAY.id,
      semester: resolvedSemester,
      assessmentCycle: assessmentCycleName,
      modes: {
        internal1: ia1 ? {
          cycleId: ia1.id,
          cycleType: ia1.cycle_type,
          name: ia1.name,
          status: isCycleActive(ia1) ? 'ACTIVE' : (ia1.reopening_expires_at && new Date(ia1.reopening_expires_at).getTime() <= Date.now() ? 'LOCKED' : ia1.status),
          deadline: ia1.marks_entry_deadline || null,
          isReopenExpired: Boolean(ia1.reopening_expires_at && new Date(ia1.reopening_expires_at).getTime() <= Date.now()),
          isEffectiveActive: isCycleActive(ia1)
        } : null,
        internal2: ia2 ? {
          cycleId: ia2.id,
          cycleType: ia2.cycle_type,
          name: ia2.name,
          status: isCycleActive(ia2) ? 'ACTIVE' : (ia2.reopening_expires_at && new Date(ia2.reopening_expires_at).getTime() <= Date.now() ? 'LOCKED' : ia2.status),
          deadline: ia2.marks_entry_deadline || null,
          isReopenExpired: Boolean(ia2.reopening_expires_at && new Date(ia2.reopening_expires_at).getTime() <= Date.now()),
          isEffectiveActive: isCycleActive(ia2)
        } : null
      },
      cycles: cycleRows.map(c => ({
        ...c,
        isEffectiveActive: isCycleActive(c),
        isReopenExpired: Boolean(c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= Date.now())
      }))
    });
  } catch (err) {
    console.error('GET /settings/active-cycle error:', err.message);
    const isMissingTable = err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02';
    if (isMissingTable) {
      return res.status(503).json({
        configured: false,
        error: 'Academic cycle configuration is not available. Required database schema has not been installed.',
        code: 'SCHEMA_NOT_INSTALLED'
      });
    }
    res.status(500).json({ error: 'Failed to resolve active cycle.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/settings/academic-years
// List all academic years with cycle counts and active cycle indicators
// ─────────────────────────────────────────────────────────────
router.get('/academic-years', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const [ayRows] = await db.execute(`
      SELECT ay.id, ay.code, ay.start_date, ay.end_date, ay.is_current, ay.created_at,
             COUNT(ac.id) AS cycle_count,
             SUM(CASE WHEN ac.status = 'ACTIVE' THEN 1 ELSE 0 END) AS active_cycle_count
      FROM academic_years ay
      LEFT JOIN assessment_cycles ac ON ac.academic_year_id = ay.id
      GROUP BY ay.id, ay.code, ay.start_date, ay.end_date, ay.is_current, ay.created_at
      ORDER BY ay.code DESC, ay.id DESC
    `);

    const formatted = ayRows.map(r => ({
      id: r.id,
      code: r.code,
      startDate: r.start_date ? String(r.start_date).slice(0, 10) : null,
      endDate: r.end_date ? String(r.end_date).slice(0, 10) : null,
      isCurrent: Number(r.is_current) === 1,
      cycleCount: Number(r.cycle_count || 0),
      activeCycleCount: Number(r.active_cycle_count || 0),
      createdAt: r.created_at
    }));

    res.json({ academicYears: formatted });
  } catch (err) {
    console.error('GET /settings/academic-years error:', err.message);
    const isMissingTable = err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02';
    if (isMissingTable) {
      return res.status(503).json({ error: 'Academic year schema is not installed.', code: 'SCHEMA_NOT_INSTALLED' });
    }
    res.status(500).json({ error: 'Failed to fetch academic years.' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/settings/academic-years
// Create a new academic year and atomically generate 4 assessment cycles in PLANNED status (Admin only)
// ─────────────────────────────────────────────────────────────
router.post('/academic-years', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if ((user.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Only System Administrator can create academic years.', code: 'ADMIN_ROLE_REQUIRED' });
    }

    const { startYear, endYear, generateCycles = true } = req.body || {};

    const sYear = parseInt(startYear, 10);
    const eYear = parseInt(endYear, 10);

    if (isNaN(sYear) || sYear < 2000 || sYear > 2100) {
      return res.status(400).json({ error: 'Valid 4-digit start year between 2000 and 2100 is required.', code: 'INVALID_START_YEAR' });
    }
    if (isNaN(eYear) || eYear !== sYear + 1) {
      return res.status(400).json({ error: `End year must be exactly one year after start year (${sYear + 1}).`, code: 'INVALID_END_YEAR' });
    }

    // Canonical label: 2027–2028 (en-dash)
    const code = `${sYear}–${eYear}`;

    // Dates are optional and default to NULL (Academic year identified by year range)
    const startDate = (req.body?.startDate && String(req.body.startDate).trim()) || null;
    const endDate = (req.body?.endDate && String(req.body.endDate).trim()) || null;

    if (startDate && endDate && new Date(endDate) <= new Date(startDate)) {
      return res.status(400).json({ error: 'Academic year end date must be strictly after start date.', code: 'INVALID_DATE_RANGE' });
    }

    await conn.beginTransaction();

    // Prevent duplicate academic year (check both en-dash and hyphen variants)
    const codeWithHyphen = `${sYear}-${eYear}`;
    const [existing] = await conn.execute(
      'SELECT id, code FROM academic_years WHERE code = ? OR code = ? FOR UPDATE',
      [code, codeWithHyphen]
    );
    if (existing.length > 0) {
      await conn.rollback();
      return res.status(409).json({ error: `Academic Year '${code}' already exists.`, code: 'DUPLICATE_ACADEMIC_YEAR' });
    }

    // Insert academic year (always is_current = 0 initially; current year switch is separate deliberate action)
    const [ayResult] = await conn.execute(
      'INSERT INTO academic_years (code, start_date, end_date, is_current) VALUES (?, ?, ?, 0)',
      [code, startDate, endDate]
    );
    const newAyId = ayResult.insertId;

    let createdCycles = [];
    if (generateCycles) {
      const standardCycles = [
        { name: 'ODD Semester - Internal Assessment 1', cycle_type: 'ODD_INTERNAL_1' },
        { name: 'ODD Semester - Internal Assessment 2', cycle_type: 'ODD_INTERNAL_2' },
        { name: 'EVEN Semester - Internal Assessment 1', cycle_type: 'EVEN_INTERNAL_1' },
        { name: 'EVEN Semester - Internal Assessment 2', cycle_type: 'EVEN_INTERNAL_2' },
      ];

      for (const sc of standardCycles) {
        const [cRes] = await conn.execute(
          `INSERT INTO assessment_cycles (academic_year_id, name, cycle_type, status)
           VALUES (?, ?, ?, 'PLANNED')`,
          [newAyId, sc.name, sc.cycle_type]
        );
        createdCycles.push({
          id: cRes.insertId,
          academic_year_id: newAyId,
          name: sc.name,
          cycle_type: sc.cycle_type,
          status: 'PLANNED'
        });
      }
    }

    await conn.commit();

    res.status(201).json({
      success: true,
      message: `Academic Year '${code}' created successfully${generateCycles ? ' with 4 planned assessment cycles' : ''}.`,
      academicYear: {
        id: newAyId,
        code,
        startDate,
        endDate,
        isCurrent: false,
        cycleCount: createdCycles.length,
        activeCycleCount: 0
      },
      cycles: createdCycles
    });
  } catch (err) {
    await conn.rollback();
    console.error('POST /settings/academic-years error:', err);
    res.status(500).json({ error: 'Failed to create academic year: ' + err.message });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/settings/academic-years/:id/generate-cycles
// Idempotently generate the 4 standard assessment cycles for an existing academic year (Admin only)
// ─────────────────────────────────────────────────────────────
router.post('/academic-years/:id/generate-cycles', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if ((user.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Only System Administrator can generate assessment cycles.', code: 'ADMIN_ROLE_REQUIRED' });
    }

    const ayId = parseInt(req.params.id, 10);
    if (isNaN(ayId)) {
      return res.status(400).json({ error: 'Invalid academic year ID.' });
    }

    await conn.beginTransaction();

    const [ayRows] = await conn.execute(
      'SELECT id, code FROM academic_years WHERE id = ? FOR UPDATE',
      [ayId]
    );
    if (ayRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Academic Year with ID '${ayId}' not found.` });
    }
    const ay = ayRows[0];

    const [existingCycles] = await conn.execute(
      'SELECT id, cycle_type, status FROM assessment_cycles WHERE academic_year_id = ? FOR UPDATE',
      [ayId]
    );
    const existingTypes = new Set(existingCycles.map(c => c.cycle_type));

    const standardCycles = [
      { name: 'ODD Semester - Internal Assessment 1', cycle_type: 'ODD_INTERNAL_1' },
      { name: 'ODD Semester - Internal Assessment 2', cycle_type: 'ODD_INTERNAL_2' },
      { name: 'EVEN Semester - Internal Assessment 1', cycle_type: 'EVEN_INTERNAL_1' },
      { name: 'EVEN Semester - Internal Assessment 2', cycle_type: 'EVEN_INTERNAL_2' },
    ];

    let inserted = [];
    for (const sc of standardCycles) {
      if (!existingTypes.has(sc.cycle_type)) {
        const [cRes] = await conn.execute(
          `INSERT INTO assessment_cycles (academic_year_id, name, cycle_type, status)
           VALUES (?, ?, ?, 'PLANNED')`,
          [ayId, sc.name, sc.cycle_type]
        );
        inserted.push({ id: cRes.insertId, name: sc.name, cycle_type: sc.cycle_type, status: 'PLANNED' });
      }
    }

    await conn.commit();

    res.json({
      success: true,
      message: `Generated ${inserted.length} assessment cycle(s) for Academic Year '${ay.code}'.`,
      academicYearId: ayId,
      academicYear: ay.code,
      generatedCycles: inserted
    });
  } catch (err) {
    await conn.rollback();
    console.error('POST /settings/academic-years/:id/generate-cycles error:', err);
    res.status(500).json({ error: 'Failed to generate cycles: ' + err.message });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// PATCH /api/settings/academic-years/:id/current
// Designate the current academic year (Admin only)
// Barred if any cycle in the currently active academic year is ACTIVE, unless exceptional override with mandatory justification is provided.
// ─────────────────────────────────────────────────────────────
router.patch('/academic-years/:id/current', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if ((user.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Only System Administrator can designate the current academic year.', code: 'ADMIN_ROLE_REQUIRED' });
    }

    const targetAyId = parseInt(req.params.id, 10);
    const { override = false, reason = '' } = req.body || {};

    if (isNaN(targetAyId)) {
      return res.status(400).json({ error: 'Invalid academic year ID.' });
    }

    await conn.beginTransaction();

    // Lock target academic year
    const [targetRows] = await conn.execute(
      'SELECT id, code, is_current FROM academic_years WHERE id = ? FOR UPDATE',
      [targetAyId]
    );
    if (targetRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Target academic year '${targetAyId}' not found.` });
    }
    const targetAy = targetRows[0];

    if (Number(targetAy.is_current) === 1) {
      await conn.rollback();
      return res.json({ success: true, message: `Academic Year '${targetAy.code}' is already the current academic year.`, academicYear: targetAy });
    }

    // Check all currently active academic years and their cycles
    const [currentAyRows] = await conn.execute(
      'SELECT id, code FROM academic_years WHERE is_current = 1 FOR UPDATE'
    );

    if (currentAyRows.length > 0) {
      const currentAyId = currentAyRows[0].id;
      const [activeCycles] = await conn.execute(
        `SELECT id, name, cycle_type, status FROM assessment_cycles 
         WHERE academic_year_id = ? AND status = 'ACTIVE' FOR UPDATE`,
        [currentAyId]
      );

      if (activeCycles.length > 0) {
        if (!override || typeof reason !== 'string' || reason.trim().length < 15) {
          await conn.rollback();
          return res.status(409).json({
            error: `Cannot switch current academic year: Assessment cycle '${activeCycles[0].name}' in currently active Academic Year '${currentAyRows[0].code}' is ACTIVE. Please complete or lock active cycles before switching, or provide an exceptional administrative override justification (min 15 characters).`,
            code: 'ACTIVE_CYCLES_IN_CURRENT_AY',
            activeCycles
          });
        }

        // Audit the exceptional switch with active cycles
        try {
          await conn.execute(
            `INSERT INTO system_error_logs 
               (module_name, user_id, user_role, user_name, error_message, stack_trace, url, user_agent)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              'AcademicYear:ExceptionalSwitchOverride',
              String(user.id || 'ADMIN'),
              'admin',
              user.name || 'Administrator',
              `Switched current academic year from '${currentAyRows[0].code}' to '${targetAy.code}' while cycle '${activeCycles[0].name}' was ACTIVE. Justification: ${reason.trim()}`,
              `Active cycles overridden: ${activeCycles.map(c => c.name).join(', ')}`,
              '/api/settings/academic-years/:id/current',
              String(req.headers['user-agent'] || 'backend')
            ]
          );
        } catch (logErr) {
          console.warn('Could not record switch audit to system_error_logs:', logErr.message);
        }
      }
    }

    // Atomically set is_current = 0 for all and 1 for targetAyId
    await conn.execute('UPDATE academic_years SET is_current = 0 WHERE id != ?', [targetAyId]);
    await conn.execute('UPDATE academic_years SET is_current = 1 WHERE id = ?', [targetAyId]);

    await conn.commit();

    res.json({
      success: true,
      message: `Academic Year '${targetAy.code}' is now designated as the Current Academic Year.`,
      academicYear: { ...targetAy, is_current: 1 }
    });
  } catch (err) {
    await conn.rollback();
    console.error('PATCH /settings/academic-years/:id/current error:', err);
    res.status(500).json({ error: 'Failed to switch current academic year: ' + err.message });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/settings/cycles
// List all assessment cycles and reopening history for an academic year (Admin only)
// ─────────────────────────────────────────────────────────────
router.get('/cycles', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const reqAyId = req.query.academicYearId ? parseInt(req.query.academicYearId, 10) : null;
    let targetAY = null;

    if (reqAyId && !isNaN(reqAyId)) {
      const [ayRows] = await db.execute(
        'SELECT id, code, is_current FROM academic_years WHERE id = ? LIMIT 1',
        [reqAyId]
      );
      if (ayRows.length > 0) targetAY = ayRows[0];
    }

    if (!targetAY) {
      const [ayRows] = await db.execute(
        'SELECT id, code, is_current FROM academic_years WHERE is_current = 1 LIMIT 1'
      );
      if (ayRows.length > 0) targetAY = ayRows[0];
    }

    if (!targetAY) {
      return res.json({ academicYear: null, cycles: [], code: 'NO_ACTIVE_ACADEMIC_YEAR' });
    }
    const activeAY = targetAY;

    const [cycleRows] = await db.execute(
      'SELECT id, academic_year_id, name, cycle_type, status, marks_entry_deadline, reopening_starts_at, reopening_expires_at FROM assessment_cycles WHERE academic_year_id = ? ORDER BY id ASC',
      [activeAY.id]
    );

    let reopeningEvents = [];
    try {
      const [events] = await db.execute(
        `SELECT re.id, re.cycle_id, ac.name AS cycle_name, re.previous_status, re.reopened_to_status,
                re.reopened_by, re.reopened_by AS admin_id, s.name AS admin_name,
                re.reopened_at, re.starts_at, re.expires_at, re.reason
         FROM cycle_reopening_events re
         JOIN assessment_cycles ac ON ac.id = re.cycle_id
         LEFT JOIN staffs s ON CAST(s.id AS CHAR) = CAST(re.reopened_by AS CHAR)
         WHERE ac.academic_year_id = ?
         ORDER BY re.id DESC`,
        [activeAY.id]
      );
      reopeningEvents = events.map(e => ({
        ...e,
        cycle_name: e.cycle_name || `Cycle #${e.cycle_id}`,
        admin_id: e.admin_id || e.reopened_by,
        admin_name: e.admin_name || (e.reopened_by === 'ADMIN' ? 'System Administrator' : (e.reopened_by ? `Admin #${e.reopened_by}` : 'Administrator'))
      }));
    } catch (_) {
      // Table may not yet be installed before migration
    }

    let sequenceOverrides = [];
    try {
      const [logs] = await db.execute(
        `SELECT id, error_message, stack_trace, endpoint, user_id, created_at
         FROM system_error_logs
         WHERE endpoint LIKE '%/api/settings/cycles/%'
           AND error_message LIKE 'EXCEPTIONAL_SEQUENCE_OVERRIDE%'
         ORDER BY id DESC`
      );
      sequenceOverrides = logs
        .map(l => {
          let meta = {};
          try {
            meta = typeof l.stack_trace === 'string' ? JSON.parse(l.stack_trace) : (l.stack_trace || {});
          } catch (_) {
            meta = {};
          }
          let fallbackReason = meta.reason;
          if (!fallbackReason && l.error_message) {
            const match = l.error_message.match(/Reason:\s*(.+)$/i);
            if (match) fallbackReason = match[1].trim();
          }
          return {
            id: l.id,
            message: l.error_message,
            adminId: meta.adminId || l.user_id,
            adminName: meta.adminName || (l.user_id ? `Admin #${l.user_id}` : 'Administrator'),
            cycleId: meta.cycleId,
            cycleName: meta.cycleName,
            targetStatus: meta.targetStatus || 'ACTIVE',
            academicYearId: meta.academicYearId,
            academicYearCode: meta.academicYearCode,
            unmetPrerequisite: meta.unmetPrerequisite,
            createdAt: meta.timestamp || l.created_at,
            reason: fallbackReason || 'Administrative Override',
            ...meta
          };
        })
        .filter(ovr => {
          if (ovr.academicYearId) {
            return Number(ovr.academicYearId) === Number(activeAY.id);
          }
          if (activeAY.code && ovr.message && ovr.message.includes(`AY '${activeAY.code}'`)) {
            return true;
          }
          return false;
        });
    } catch (_) {}

    // Evaluate active cycles and institutional state for the target academic year
    const isCycleEffectiveActive = (c) => {
      if (c.status !== 'ACTIVE') return false;
      const now = Date.now();
      if (c.reopening_starts_at && new Date(c.reopening_starts_at).getTime() > now) return false;
      if (c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= now) return false;
      return true;
    };

    const activeCyclesInAy = cycleRows.filter(isCycleEffectiveActive);
    const oddActive = activeCyclesInAy.some(c => c.cycle_type.startsWith('ODD_'));
    const evenActive = activeCyclesInAy.some(c => c.cycle_type.startsWith('EVEN_'));

    let configured = false;
    let semester = null;
    let cycleStatusCode = null;
    let assessmentCycleDisplay = null;

    if (oddActive && evenActive) {
      configured = false;
      cycleStatusCode = 'AMBIGUOUS_SEMESTER_STATE';
      semester = 'Ambiguous';
      assessmentCycleDisplay = activeCyclesInAy.map(c => c.name).join(', ');
    } else if (oddActive) {
      configured = true;
      semester = 'ODD SEM';
      assessmentCycleDisplay = activeCyclesInAy.map(c => c.name).join(', ');
    } else if (evenActive) {
      configured = true;
      semester = 'EVEN SEM';
      assessmentCycleDisplay = activeCyclesInAy.map(c => c.name).join(', ');
    } else {
      configured = false;
      cycleStatusCode = 'SEMESTER_UNRESOLVED';
      semester = null;
      assessmentCycleDisplay = null;
    }

    res.json({
      configured,
      code: cycleStatusCode,
      semester,
      assessmentCycle: assessmentCycleDisplay,
      academicYear: activeAY.code,
      academicYearId: activeAY.id,
      isCurrent: Number(activeAY.is_current) === 1,
      cycles: cycleRows,
      reopeningEvents,
      sequenceOverrides
    });
  } catch (err) {
    console.error('GET /settings/cycles error:', err.message);
    const isMissingTable = err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146 || err.sqlState === '42S02';
    if (isMissingTable) {
      return res.status(503).json({ error: 'Academic cycle schema is not installed.', code: 'SCHEMA_NOT_INSTALLED' });
    }
    res.status(500).json({ error: 'Failed to fetch cycles.' });
  }
});

// ─────────────────────────────────────────────────────────────
// INSTITUTIONAL SEQUENCE ENFORCEMENT HELPER
// Enforces:
// 1. Cross-semester within AY: EVEN semester cycles require both ODD IA1 & ODD IA2 to be COMPLETED, LOCKED, or ARCHIVED.
// 2. Cross-Academic-Year: Next AY's ODD semester cycles require previous AY's EVEN IA1 & EVEN IA2 to be COMPLETED, LOCKED, or ARCHIVED.
// Note: Intra-semester IA1 and IA2 are independently activatable (no prerequisite between IA1 and IA2 within same semester).
// ─────────────────────────────────────────────────────────────
export async function verifyCycleSequencePrerequisites(conn, currentCycle, currentAy) {
  const cType = currentCycle.cycle_type;
  const parity = cType.startsWith('ODD_') ? 'ODD' : 'EVEN';

  // Rule 1: Cross-semester within AY:
  // EVEN semester cycles (EVEN IA1 and EVEN IA2) cannot become ACTIVE until both ODD IA1 and ODD IA2 are COMPLETED, LOCKED, or ARCHIVED
  if (parity === 'EVEN') {
    const [oddCycles] = await conn.execute(
      `SELECT id, name, cycle_type, status FROM assessment_cycles 
       WHERE academic_year_id = ? AND cycle_type IN ('ODD_INTERNAL_1', 'ODD_INTERNAL_2')
       FOR SHARE`,
      [currentCycle.academic_year_id]
    );

    const odd1 = oddCycles.find(c => c.cycle_type === 'ODD_INTERNAL_1');
    const odd2 = oddCycles.find(c => c.cycle_type === 'ODD_INTERNAL_2');

    if (!odd1 || !odd2) {
      return {
        allowed: false,
        status: 400,
        code: 'SEQUENCE_VIOLATION_ODD_CYCLES_MISSING',
        error: `Institutional sequence violation: Cannot activate ${cType} because required ODD semester cycles (ODD IA1, ODD IA2) are not configured for Academic Year '${currentAy.code}'.`
      };
    }

    const uncompletedOdd = [odd1, odd2].filter(c => !['COMPLETED', 'LOCKED', 'ARCHIVED'].includes(c.status));
    if (uncompletedOdd.length > 0) {
      return {
        allowed: false,
        status: 400,
        code: 'SEQUENCE_VIOLATION_ODD_NOT_COMPLETED',
        error: `Institutional sequence violation: Assessment cycle '${currentCycle.name}' (${cType}) cannot become ACTIVE until both ODD IA1 and ODD IA2 are COMPLETED or LOCKED. Currently uncompleted: ${uncompletedOdd.map(c => `'${c.name}' (${c.status})`).join(', ')}.`
      };
    }
  }

  // Rule 2: Cross-Academic-Year:
  // Next academic year's ODD cycles cannot become ACTIVE until previous academic year's EVEN IA1 and EVEN IA2 are COMPLETED, LOCKED, or ARCHIVED
  if (parity === 'ODD') {
    const match = String(currentAy.code).match(/(\d{4})/);
    if (match) {
      const currentStartYear = parseInt(match[1], 10);
      const [allAYs] = await conn.execute(
        'SELECT id, code FROM academic_years WHERE id != ? FOR SHARE',
        [currentAy.id]
      );

      // Find chronologically immediately preceding academic year
      let prevAY = null;
      let maxPrevStartYear = -1;
      for (const ay of allAYs) {
        const m = String(ay.code).match(/(\d{4})/);
        if (m) {
          const sy = parseInt(m[1], 10);
          if (sy < currentStartYear && sy > maxPrevStartYear) {
            maxPrevStartYear = sy;
            prevAY = ay;
          }
        }
      }

      if (prevAY) {
        const [prevEvenCycles] = await conn.execute(
          `SELECT id, name, cycle_type, status FROM assessment_cycles 
           WHERE academic_year_id = ? AND cycle_type IN ('EVEN_INTERNAL_1', 'EVEN_INTERNAL_2')
           FOR SHARE`,
          [prevAY.id]
        );

        const prevEven1 = prevEvenCycles.find(c => c.cycle_type === 'EVEN_INTERNAL_1');
        const prevEven2 = prevEvenCycles.find(c => c.cycle_type === 'EVEN_INTERNAL_2');

        // Enforce if the preceding academic year has cycle management configured
        if (prevEven1 || prevEven2 || prevEvenCycles.length > 0) {
          if (!prevEven1 || !prevEven2) {
            return {
              allowed: false,
              status: 400,
              code: 'SEQUENCE_VIOLATION_PREV_EVEN_MISSING',
              error: `Institutional sequence violation: Cannot activate '${currentCycle.name}' (${cType}) for Academic Year '${currentAy.code}' because preceding Academic Year '${prevAY.code}' does not have complete EVEN semester cycles configured.`
            };
          }

          const uncompletedPrevEven = [prevEven1, prevEven2].filter(c => !['COMPLETED', 'LOCKED', 'ARCHIVED'].includes(c.status));
          if (uncompletedPrevEven.length > 0) {
            return {
              allowed: false,
              status: 400,
              code: 'SEQUENCE_VIOLATION_PREV_EVEN_NOT_COMPLETED',
              error: `Institutional sequence violation: Assessment cycle '${currentCycle.name}' (${cType}) for Academic Year '${currentAy.code}' cannot become ACTIVE until preceding Academic Year '${prevAY.code}' EVEN semester cycles are COMPLETED or LOCKED. Currently uncompleted in '${prevAY.code}': ${uncompletedPrevEven.map(c => `'${c.name}' (${c.status})`).join(', ')}.`
            };
          }
        }
      }
    }
  }

  return { allowed: true };
}

/**
 * Evaluates whether any active cycle conflicts with activating or reopening currentCycle:
 * - Allowed: Same semester parity in the same academic year (ODD IA1 & ODD IA2, or EVEN IA1 & EVEN IA2 can be concurrently active).
 * - Blocked: Opposite semester parity in the same academic year (ODD vs EVEN).
 * - Blocked: Active cycle in a different academic year.
 */
export function checkActiveCycleConflict(activeCycles, currentCycle, currentAy, action = 'activate') {
  const curParity = currentCycle.cycle_type.startsWith('ODD_') ? 'ODD' : 'EVEN';
  const oppositeParity = curParity === 'ODD' ? 'EVEN' : 'ODD';
  const actionVerb = action === 'reopen' ? 'reopen' : 'activate';

  const conflictCycle = activeCycles.find(ac => {
    const isSameAy = String(ac.academic_year_id) === String(currentCycle.academic_year_id);
    const acParity = ac.cycle_type.startsWith('ODD_') ? 'ODD' : 'EVEN';
    // Same academic year and same semester parity is explicitly permitted
    if (isSameAy && acParity === curParity) {
      return false;
    }
    return true;
  });

  if (!conflictCycle) {
    return { hasConflict: false };
  }

  const isSameAy = String(conflictCycle.academic_year_id) === String(currentCycle.academic_year_id);
  const ayName = currentAy?.code || currentCycle.ay_code || 'current academic year';

  return {
    hasConflict: true,
    conflictCycle,
    isSameAy,
    status: 409,
    code: isSameAy ? 'AMBIGUOUS_SEMESTER_STATE_CONFLICT' : 'CROSS_AY_ACTIVE_CYCLE_CONFLICT',
    error: isSameAy
      ? `Academic sequence conflict: Cannot ${actionVerb} ${curParity} semester cycle '${currentCycle.name}' while ${oppositeParity} semester cycle '${conflictCycle.name}' is still ACTIVE. Please complete or lock active ${oppositeParity} semester cycles first.`
      : (action === 'reopen'
          ? `Cross-academic-year conflict: Cannot reopen cycle '${currentCycle.name}' because assessment cycle '${conflictCycle.name}' in Academic Year '${conflictCycle.ay_code || conflictCycle.academic_year_id}' is currently ACTIVE. Only one cycle across the institution may be active at a time.`
          : `Cross-academic-year conflict: Assessment cycle '${conflictCycle.name}' in Academic Year '${conflictCycle.ay_code || conflictCycle.academic_year_id}' is currently ACTIVE. Only one cycle across the institution may be active at a time. Please complete or lock it before activating cycles in '${ayName}'.`)
  };
}

/**
 * Automatically transitions expired reopened assessment cycles to LOCKED status
 * and clears their reopening start and expiry timestamps.
 * 
 * Strict safety guarantees:
 * - Only affects cycles with status = 'ACTIVE' and reopening_expires_at IS NOT NULL where NOW() >= reopening_expires_at.
 * - Normal ACTIVE cycles without an exceptional reopening window are NEVER affected.
 * - Called during state-mutating lifecycle actions and write validations; never on GET requests.
 */
export async function autoRelockExpiredCycles(connOrDb) {
  const executor = connOrDb || db;
  try {
    const [result] = await executor.execute(`
      UPDATE assessment_cycles
      SET status = 'LOCKED', reopening_starts_at = NULL, reopening_expires_at = NULL
      WHERE status = 'ACTIVE'
        AND reopening_expires_at IS NOT NULL
        AND NOW() >= reopening_expires_at
    `);
    return result?.affectedRows || 0;
  } catch (err) {
    console.warn('Auto-relock expired cycles check warning:', err.message);
    return 0;
  }
}

/**
 * Validates custom reopening schedule parameters.
 */
export function validateReopeningSchedule({ startDate, startTime, endDate, endTime, startsAt: inputStartsAt, expiresAt: inputExpiresAt, nowMs = Date.now() }) {
  let startsAt = null;
  let expiresAt = null;

  if (startDate && startTime) {
    startsAt = new Date(`${startDate}T${startTime}`);
  } else if (inputStartsAt) {
    startsAt = new Date(inputStartsAt);
  } else {
    startsAt = new Date(nowMs);
  }

  if (endDate && endTime) {
    expiresAt = new Date(`${endDate}T${endTime}`);
  } else if (inputExpiresAt) {
    expiresAt = new Date(inputExpiresAt);
  }

  if (!startsAt || isNaN(startsAt.getTime())) {
    return {
      isValid: false,
      status: 400,
      code: 'INVALID_START_DATETIME',
      error: 'A valid reopening start date and time are required.'
    };
  }

  if (!expiresAt || isNaN(expiresAt.getTime())) {
    return {
      isValid: false,
      status: 400,
      code: 'INVALID_END_DATETIME',
      error: 'A valid reopening end date and time are required.'
    };
  }

  // Validation: Start date/time must not be in the past (allowing 10-minute transit buffer)
  if (startsAt.getTime() < nowMs - 600000) {
    return {
      isValid: false,
      status: 400,
      code: 'START_DATE_IN_PAST',
      error: 'Reopening start date/time cannot be in the past.'
    };
  }

  // Validation: End date/time must be strictly later than start date/time
  if (expiresAt.getTime() <= startsAt.getTime()) {
    return {
      isValid: false,
      status: 400,
      code: 'END_DATE_BEFORE_START',
      error: 'Reopening end date/time must be later than the start date/time.'
    };
  }

  return {
    isValid: true,
    startsAt,
    expiresAt
  };
}

// ─────────────────────────────────────────────────────────────
// PATCH /api/settings/cycles/:id/status
// Institutional lifecycle transition (Admin only: PLANNED -> ACTIVE -> COMPLETED -> LOCKED)
// ─────────────────────────────────────────────────────────────
router.patch('/cycles/:id/status', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if ((user.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Only System Administrator can manage institutional assessment cycle lifecycle.', code: 'ADMIN_ROLE_REQUIRED' });
    }

    const cycleId = req.params.id;
    const { status: targetStatus } = req.body;

    const allowedStatuses = ['PLANNED', 'ACTIVE', 'COMPLETED', 'LOCKED'];
    if (!targetStatus || !allowedStatuses.includes(targetStatus)) {
      return res.status(400).json({ error: `Invalid target status '${targetStatus}'. Allowed: ${allowedStatuses.join(', ')}.` });
    }

    await conn.beginTransaction();
    await autoRelockExpiredCycles(conn);

    // Global Lock Order: academic_years → assessment_cycles
    // 1. Read cycle to identify academic_year_id without lock
    const [preCycle] = await conn.execute(
      'SELECT id, academic_year_id FROM assessment_cycles WHERE id = ?',
      [cycleId]
    );
    if (preCycle.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Assessment cycle '${cycleId}' not found.` });
    }

    // 2. Lock academic_years in SHARE mode (consistent global lock order)
    const [ayRows] = await conn.execute(
      'SELECT id, code, is_current FROM academic_years WHERE id = ? FOR SHARE',
      [preCycle[0].academic_year_id]
    );
    const currentAy = ayRows[0];

    // 3. Lock cycle row FOR UPDATE
    const [cycleRows] = await conn.execute(
      'SELECT id, academic_year_id, name, cycle_type, status, reopening_expires_at FROM assessment_cycles WHERE id = ? FOR UPDATE',
      [cycleId]
    );
    if (cycleRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Assessment cycle '${cycleId}' not found.` });
    }
    const currentCycle = cycleRows[0];
    const currentStatus = currentCycle.status;

    // Reject direct reactivation via status patch
    if (targetStatus === 'ACTIVE' && (currentStatus === 'COMPLETED' || currentStatus === 'LOCKED' || currentStatus === 'FROZEN' || currentStatus === 'ARCHIVED')) {
      await conn.rollback();
      return res.status(400).json({
        error: 'Completed or Locked assessment cycles cannot be reactivated via status transition. Use the exceptional reopening endpoint (/api/settings/cycles/:id/reopen).',
        code: 'USE_EXCEPTIONAL_REOPENING'
      });
    }

    // Validate forward lifecycle rules
    if (currentStatus === 'PLANNED' && targetStatus !== 'ACTIVE') {
      await conn.rollback();
      return res.status(400).json({ error: `Invalid transition: Cycle in PLANNED status can only transition to ACTIVE.` });
    }
    if (currentStatus === 'ACTIVE' && targetStatus === 'PLANNED') {
      await conn.rollback();
      return res.status(400).json({ error: `Invalid transition: Active cycle cannot be reverted to PLANNED.` });
    }
    if (currentStatus === 'LOCKED') {
      await conn.rollback();
      return res.status(400).json({ error: `Invalid transition: Cycle is LOCKED and cannot be altered via normal status update.` });
    }

    // Sequence enforcement, Admin-only exceptional sequence override, and single-active-cycle conflict check
    if (targetStatus === 'ACTIVE') {
      const { override = false, overrideConfirm = false, reason = '' } = req.body || {};
      const seqCheck = await verifyCycleSequencePrerequisites(conn, currentCycle, currentAy);

      if (!seqCheck.allowed) {
        if (!override) {
          await conn.rollback();
          return res.status(seqCheck.status).json({
            error: seqCheck.error,
            code: seqCheck.code,
            canOverride: (user.role || '').toLowerCase() === 'admin',
            unmetPrerequisite: seqCheck.error
          });
        }

        // Validate exceptional sequence override requirements:
        // 1. Only admin role can override
        if ((user.role || '').toLowerCase() !== 'admin') {
          await conn.rollback();
          return res.status(403).json({
            error: 'Unauthorized: Only System Administrator can execute an exceptional sequence override.',
            code: 'ADMIN_OVERRIDE_REQUIRED'
          });
        }

        // 2. Explicit confirmation required
        if (overrideConfirm !== true) {
          await conn.rollback();
          return res.status(400).json({
            error: 'Explicit confirmation (overrideConfirm: true) is required to execute an exceptional sequence override.',
            code: 'OVERRIDE_CONFIRMATION_REQUIRED'
          });
        }

        // 3. Mandatory justification (min 15 characters)
        if (!reason || typeof reason !== 'string' || reason.trim().length < 15) {
          await conn.rollback();
          return res.status(400).json({
            error: 'A mandatory justification of at least 15 characters is required to override an institutional sequence restriction.',
            code: 'INVALID_OVERRIDE_REASON'
          });
        }

        // 4. Audit exceptional sequence override in dedicated immutable audit log
        try {
          const auditMeta = {
            action: 'EXCEPTIONAL_SEQUENCE_OVERRIDE',
            cycleId: currentCycle.id,
            cycleName: currentCycle.name,
            cycleType: currentCycle.cycle_type,
            targetStatus: 'ACTIVE',
            academicYearId: currentAy.id,
            academicYearCode: currentAy.code,
            unmetPrerequisite: seqCheck.error,
            adminId: String(user.id || 'ADMIN'),
            adminName: user.name || 'Administrator',
            adminRole: 'admin',
            reason: reason.trim(),
            timestamp: new Date().toISOString(),
            ipAddress: req.ip || req.headers['x-forwarded-for'] || '127.0.0.1'
          };

          await conn.execute(
            `INSERT INTO system_error_logs 
               (error_message, stack_trace, endpoint, user_id)
             VALUES (?, ?, ?, ?)`,
            [
              `EXCEPTIONAL_SEQUENCE_OVERRIDE | Action: Activated '${currentCycle.name}' (${currentCycle.cycle_type}) for AY '${currentAy.code}' | Unmet Prerequisite: ${seqCheck.error} | Admin: ${user.name || user.id} | Reason: ${reason.trim()}`,
              JSON.stringify(auditMeta),
              '/api/settings/cycles/:id/status?override=true',
              String(user.id || 'ADMIN')
            ]
          );
        } catch (auditErr) {
          console.warn('Could not record sequence override audit to system_error_logs:', auditErr.message);
        }
      }

      // Active cycle conflict check across institution
      const [activeCycles] = await conn.execute(
        `SELECT ac.id, ac.name, ac.cycle_type, ac.status, ac.academic_year_id, ay.code AS ay_code
         FROM assessment_cycles ac
         JOIN academic_years ay ON ay.id = ac.academic_year_id
         WHERE ac.status = 'ACTIVE' AND ac.id != ?
         FOR UPDATE`,
        [cycleId]
      );
      const conflictCheck = checkActiveCycleConflict(activeCycles, currentCycle, currentAy, 'activate');
      if (conflictCheck.hasConflict) {
        await conn.rollback();
        return res.status(conflictCheck.status).json({
          error: conflictCheck.error,
          code: conflictCheck.code
        });
      }
    }

    // Decision 2: In-flight unsubmitted drafts remain stored as 'draft' without mutation
    await conn.execute(
      'UPDATE assessment_cycles SET status = ?, reopening_starts_at = NULL, reopening_expires_at = NULL WHERE id = ?',
      [targetStatus, cycleId]
    );

    await conn.commit();
    res.json({
      success: true,
      message: `Assessment cycle '${currentCycle.name}' successfully transitioned from ${currentStatus} to ${targetStatus}.`,
      cycle: { ...currentCycle, status: targetStatus, reopening_starts_at: null, reopening_expires_at: null }
    });
  } catch (err) {
    await conn.rollback();
    console.error('PATCH /settings/cycles/:id/status error:', err);
    res.status(500).json({ error: 'Failed to update cycle status: ' + err.message });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/settings/cycles/:id/reopen
// Exceptional Admin reopening for a COMPLETED or LOCKED cycle (Custom Scheduled Window)
// ─────────────────────────────────────────────────────────────
router.post('/cycles/:id/reopen', async (req, res) => {
  const conn = await db.getConnection();
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const user = token ? verifyAuthToken(token) : (req.user || req.session?.user || null);

    if (!user || !user.id) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if ((user.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Only System Administrator can exceptionally reopen assessment cycles.', code: 'ADMIN_ROLE_REQUIRED' });
    }

    const cycleId = req.params.id;
    const {
      reason,
      overrideReason,
      override = false,
      overrideConfirm = false,
      confirm,
      startDate,
      startTime,
      endDate,
      endTime,
      startsAt: inputStartsAt,
      expiresAt: inputExpiresAt
    } = req.body;

    const effectiveReason = (overrideReason || reason || '').trim();
    if (!effectiveReason || effectiveReason.length < 15) {
      return res.status(400).json({
        error: 'A mandatory audit justification of at least 15 characters is required to reopen an assessment cycle.',
        code: 'INVALID_REOPEN_REASON'
      });
    }

    if (confirm !== true) {
      return res.status(400).json({
        error: 'Explicit confirmation (confirm: true) is required to reopen an assessment cycle.',
        code: 'CONFIRMATION_REQUIRED'
      });
    }

    // Resolve & validate custom reopening schedule
    const scheduleValidation = validateReopeningSchedule({
      startDate,
      startTime,
      endDate,
      endTime,
      startsAt: inputStartsAt,
      expiresAt: inputExpiresAt
    });

    if (!scheduleValidation.isValid) {
      return res.status(scheduleValidation.status).json({
        error: scheduleValidation.error,
        code: scheduleValidation.code
      });
    }

    const { startsAt, expiresAt } = scheduleValidation;

    await conn.beginTransaction();
    await autoRelockExpiredCycles(conn);

    // Global Lock Order: academic_years → assessment_cycles
    // 1. Read cycle to identify academic_year_id without lock
    const [preCycle] = await conn.execute(
      'SELECT id, academic_year_id FROM assessment_cycles WHERE id = ?',
      [cycleId]
    );
    if (preCycle.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Assessment cycle '${cycleId}' not found.` });
    }

    // 2. Lock academic_years in SHARE mode (consistent global lock order)
    const [ayRows] = await conn.execute(
      'SELECT id, code, is_current FROM academic_years WHERE id = ? FOR SHARE',
      [preCycle[0].academic_year_id]
    );
    const currentAy = ayRows[0];

    // 3. Lock cycle row FOR UPDATE
    const [cycleRows] = await conn.execute(
      'SELECT id, academic_year_id, name, cycle_type, status FROM assessment_cycles WHERE id = ? FOR UPDATE',
      [cycleId]
    );
    if (cycleRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Assessment cycle '${cycleId}' not found.` });
    }
    const currentCycle = cycleRows[0];
    const prevStatus = currentCycle.status;

    if (!['COMPLETED', 'LOCKED', 'FROZEN', 'ARCHIVED'].includes(prevStatus)) {
      await conn.rollback();
      return res.status(400).json({
        error: `Assessment cycle '${currentCycle.name}' is currently ${prevStatus}. Only COMPLETED or LOCKED cycles can be exceptionally reopened.`,
        code: 'CYCLE_NOT_REOPENIBLE'
      });
    }

    // Sequence check: Exceptional reopening must not silently bypass sequence enforcement
    const seqCheck = await verifyCycleSequencePrerequisites(conn, currentCycle, currentAy);
    if (!seqCheck.allowed) {
      if (!override) {
        await conn.rollback();
        return res.status(seqCheck.status).json({
          error: seqCheck.error,
          code: seqCheck.code,
          canOverride: (user.role || '').toLowerCase() === 'admin',
          unmetPrerequisite: seqCheck.error
        });
      }

      // Validate exceptional sequence override requirements:
      // 1. Only admin role can override
      if ((user.role || '').toLowerCase() !== 'admin') {
        await conn.rollback();
        return res.status(403).json({
          error: 'Unauthorized: Only System Administrator can execute an exceptional sequence override.',
          code: 'ADMIN_OVERRIDE_REQUIRED'
        });
      }

      // 2. Explicit confirmation required
      if (overrideConfirm !== true) {
        await conn.rollback();
        return res.status(400).json({
          error: 'Explicit confirmation (overrideConfirm: true) is required to execute an exceptional sequence override.',
          code: 'OVERRIDE_CONFIRMATION_REQUIRED'
        });
      }

      // 3. Mandatory justification (min 15 characters)
      if (effectiveReason.length < 15) {
        await conn.rollback();
        return res.status(400).json({
          error: 'A mandatory justification of at least 15 characters is required to override an institutional sequence restriction.',
          code: 'INVALID_OVERRIDE_REASON'
        });
      }

      // 4. Audit exceptional sequence override
      try {
        const auditMeta = {
          action: 'EXCEPTIONAL_SEQUENCE_OVERRIDE_REOPEN',
          cycleId: currentCycle.id,
          cycleName: currentCycle.name,
          cycleType: currentCycle.cycle_type,
          targetStatus: 'ACTIVE',
          academicYearId: currentAy.id,
          academicYearCode: currentAy.code,
          unmetPrerequisite: seqCheck.error,
          adminId: String(user.id || 'ADMIN'),
          adminName: user.name || 'Administrator',
          adminRole: 'admin',
          reason: effectiveReason,
          timestamp: new Date().toISOString(),
          ipAddress: req.ip || req.headers['x-forwarded-for'] || '127.0.0.1'
        };

        await conn.execute(
          `INSERT INTO system_error_logs 
             (error_message, stack_trace, endpoint, user_id)
           VALUES (?, ?, ?, ?)`,
          [
            `EXCEPTIONAL_SEQUENCE_OVERRIDE | Action: Reopened '${currentCycle.name}' (${currentCycle.cycle_type}) for AY '${currentAy.code}' | Unmet Prerequisite: ${seqCheck.error} | Admin: ${user.name || user.id} | Reason: ${effectiveReason}`,
            JSON.stringify(auditMeta),
            '/api/settings/cycles/:id/reopen?override=true',
            String(user.id || 'ADMIN')
          ]
        );
      } catch (auditErr) {
        console.warn('Could not record reopen sequence override audit to system_error_logs:', auditErr.message);
      }
    }

    // Active cycle conflict check across institution for reopening
    const [activeCycles] = await conn.execute(
      `SELECT ac.id, ac.name, ac.cycle_type, ac.status, ac.academic_year_id, ay.code AS ay_code
       FROM assessment_cycles ac
       JOIN academic_years ay ON ay.id = ac.academic_year_id
       WHERE ac.status = 'ACTIVE' AND ac.id != ?
       FOR UPDATE`,
      [cycleId]
    );
    const conflictCheck = checkActiveCycleConflict(activeCycles, currentCycle, currentAy, 'reopen');
    if (conflictCheck.hasConflict) {
      await conn.rollback();
      return res.status(conflictCheck.status).json({
        error: conflictCheck.error,
        code: conflictCheck.code
      });
    }

    const reopenedAt = new Date();

    // Update cycle status, start, and expiry
    await conn.execute(
      'UPDATE assessment_cycles SET status = ?, reopening_starts_at = ?, reopening_expires_at = ? WHERE id = ?',
      ['ACTIVE', startsAt, expiresAt, cycleId]
    );

    // Record immutable audit row in cycle_reopening_events
    try {
      await conn.execute(
        `INSERT INTO cycle_reopening_events
           (cycle_id, previous_status, reopened_to_status, reopened_by, reopened_at, starts_at, expires_at, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cycleId,
          prevStatus,
          'ACTIVE',
          String(user.id || 'ADMIN'),
          reopenedAt,
          startsAt,
          expiresAt,
          effectiveReason
        ]
      );
    } catch (auditErr) {
      console.warn('Audit table insertion warning (table may be pending migration):', auditErr.message);
    }

    await conn.commit();
    res.json({
      success: true,
      message: `Assessment cycle '${currentCycle.name}' has been exceptionally reopened from ${startsAt.toISOString()} to ${expiresAt.toISOString()}.`,
      startsAt,
      expiresAt,
      cycle: { ...currentCycle, status: 'ACTIVE', reopening_starts_at: startsAt, reopening_expires_at: expiresAt }
    });
  } catch (err) {
    await conn.rollback();
    console.error('POST /settings/cycles/:id/reopen error:', err);
    res.status(500).json({ error: 'Failed to reopen cycle: ' + err.message });
  } finally {
    conn.release();
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/settings/:key
// Get a specific setting (like marks_entry_deadline)
// ─────────────────────────────────────────────────────────────
router.get('/:key', async (req, res) => {
  try {
    const { key } = req.params;
    
    // Special case for .env file editor
    if (key === 'env') {
      const envPath = path.join(__dirname, '..', '.env');
      if (fs.existsSync(envPath)) {
        const envContent = fs.readFileSync(envPath, 'utf8');
        return res.json({ value: envContent });
      } else {
        return res.json({ value: '' });
      }
    }

    const [rows] = await db.execute(
      'SELECT setting_value FROM system_settings WHERE setting_key = ?',
      [key]
    );
    
    if (rows.length === 0) {
      return res.json({ value: null });
    }
    res.json({ value: rows[0].setting_value });
  } catch (err) {
    console.error('GET /settings error:', err);
    res.status(500).json({ error: 'Failed to fetch setting.' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/settings/:key
// Set a system setting (HOD only logic applied in frontend)
// ─────────────────────────────────────────────────────────────
router.post('/:key', async (req, res) => {
  try {
    const { key } = req.params;
    const { value, adminPassword } = req.body;
    
    if (value === undefined) return res.status(400).json({ error: 'Value is required' });

    // Special case for .env file editor
    if (key === 'env') {

      const envPath = path.join(__dirname, '..', '.env');
      fs.writeFileSync(envPath, value, 'utf8');
      
      // Dynamically reload connection pool with new credentials
      db.reconnect();
      
      return res.json({ success: true, message: 'Environment settings updated and applied instantly! The database connection has been reloaded.' });
    }

    // Insert or update
    await db.execute(
      `INSERT INTO system_settings (setting_key, setting_value) 
       VALUES (?, ?) 
       ON DUPLICATE KEY UPDATE setting_value = ?`,
      [key, value, value]
    );

    // If setting a deadline, create a notification for all staff
    if (key === 'marks_entry_deadline') {
      const deadlineDate = new Date(value).toLocaleDateString('en-IN');
      await db.execute(
        `INSERT INTO notifications (target_role, title, message, link)
         VALUES ('all', 'Marks Entry Deadline Set', ?, '/dashboard')`,
        [`The marks entry deadline has been updated to ${deadlineDate}. All faculty and class coordinators please ensure marks entries are completed on time.`]
      );
    }

    res.json({ success: true, message: 'Setting updated successfully.' });
  } catch (err) {
    console.error('POST /settings error:', err);
    res.status(500).json({ error: 'Failed to update setting.' });
  }
});

export default router;
