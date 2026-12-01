import express from 'express';
import db from '../db.js';
import {
  getAuthenticatedUser,
  resolveActingStaff,
  getActiveDepartmentHod,
  canonicalizeDepartment,
  isStaffClassIncharge
} from './marks.js';

const router = express.Router();

const APPROVED_COORDINATOR_CLASS_ROLES = new Set([
  'class coordinator',
  'class_coordinator',
  'assistant coordinator',
  'assistant_coordinator'
]);

export function isApprovedCoordinatorClassRole(rawClassRole) {
  if (typeof rawClassRole !== 'string') return false;
  const normalized = rawClassRole.trim().toLowerCase().replace(/\s+/g, ' ');
  return APPROVED_COORDINATOR_CLASS_ROLES.has(normalized);
}

// Helper: Resolve whether a verified non-leadership staff member is an authentic class coordinator
async function resolveIsClassCoordinator(staff, callerRole) {
  if (callerRole === 'class_coordinator') return true;
  if (!staff || !staff.id) return false;
  try {
    const [staffRows] = await db.execute(
      'SELECT class_role FROM staffs WHERE id = ? LIMIT 1',
      [staff.id]
    );
    if (isApprovedCoordinatorClassRole(staffRows[0]?.class_role)) {
      return true;
    }
    const [assignedClasses] = await db.execute(
      "SELECT id, class_coordinator, asst_coordinator FROM classes WHERE (class_coordinator IS NOT NULL AND TRIM(class_coordinator) <> '') OR (asst_coordinator IS NOT NULL AND TRIM(asst_coordinator) <> '')"
    );
    return assignedClasses.some(c => isStaffClassIncharge(c, staff));
  } catch {
    return false;
  }
}

// ─────────────────────────────────────────────────────────────
// GET /api/notifications/:role/:userId
// Fetch notifications for a user based on verified server authentication
// ─────────────────────────────────────────────────────────────
router.get('/:role/:userId', async (req, res) => {
  try {
    const authUser = getAuthenticatedUser(req);
    if (!authUser || !authUser.id) {
      return res.status(401).json({ error: 'Authentication required to fetch notifications.' });
    }

    let staff;
    try {
      staff = await resolveActingStaff(db, authUser.id, authUser.pwf);
    } catch (authErr) {
      return res.status(authErr.status || 401).json({ error: authErr.message || 'Unauthorized authentication context.' });
    }
    if (!staff) {
      return res.status(403).json({ error: 'Unauthorized: User not found in staff registry.' });
    }

    const requestedRole = String(req.params.role || '').toLowerCase().trim();
    const rawTargetUserId = String(req.params.userId || '').trim();
    const canonicalTargetUserId = rawTargetUserId === 'S_CHITRA' ? 'FAC002' : rawTargetUserId;
    const canonicalCallerId = String(staff.id) === 'S_CHITRA' ? 'FAC002' : String(staff.id);
    const callerRole = String(staff.role || '').toLowerCase().trim();

    const isLeadership = ['admin', 'principal', 'vice_principal'].includes(callerRole);

    // Prevent cross-user IDOR: non-leadership users can only fetch their own notifications
    if (!isLeadership && canonicalCallerId !== canonicalTargetUserId) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to access another user\'s notifications.' });
    }

    // Prevent role impersonation via URL :role parameter
    if (!isLeadership && ['admin', 'principal', 'vice_principal'].includes(requestedRole)) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to impersonate leadership roles.' });
    }

    // Derive department, active HOD appointment, and class-coordinator status strictly server-side
    const effectiveDept = isLeadership ? (req.query.department || staff.department || '') : (staff.department || '');
    let isAppointedHod = false;
    let isVerifiedCoordinator = false;

    if (!isLeadership) {
      const deptCanonical = canonicalizeDepartment(effectiveDept);
      const activeHod = deptCanonical ? await getActiveDepartmentHod(db, deptCanonical) : null;
      isAppointedHod = Boolean(activeHod && canonicalCallerId === String(activeHod.id));
      isVerifiedCoordinator = await resolveIsClassCoordinator(staff, callerRole);

      if (requestedRole === 'hod' && !isAppointedHod && callerRole !== 'hod') {
        return res.status(403).json({ error: 'Forbidden: You are not authorized to impersonate HOD.' });
      }
      if (requestedRole === 'class_coordinator' && !isVerifiedCoordinator) {
        return res.status(403).json({ error: 'Forbidden: You are not authorized to impersonate Class Coordinator.' });
      }
    }

    const userId = canonicalTargetUserId;

    // Derive matchingRoles strictly from verified server-side identity (never from req.params.role)
    const effectiveRole = isLeadership
      ? callerRole
      : (isAppointedHod
        ? 'hod'
        : (isVerifiedCoordinator ? 'class_coordinator' : (callerRole === 'hod' ? 'faculty' : (callerRole || 'faculty'))));

    const matchingRoles = new Set([effectiveRole, 'all', 'all_staff']);

    if (isLeadership) {
      matchingRoles.add('admin');
      matchingRoles.add('staff');
      matchingRoles.add('faculty');
      matchingRoles.add('hod');
      matchingRoles.add('class_coordinator');
    } else {
      matchingRoles.add('staff');
      matchingRoles.add('faculty');
      if (isAppointedHod) {
        matchingRoles.add('hod');
      }
      if (isVerifiedCoordinator) {
        matchingRoles.add('class_coordinator');
      }
    }

    const rolesArray = Array.from(matchingRoles);
    const rolePlaceholders = rolesArray.map(() => '?').join(', ');

    if (isLeadership) {
      // Leadership (admin, principal, vice_principal) has institution-wide visibility across all departments
      const query = `
        SELECT * FROM notifications 
        WHERE (target_id = ?) 
           OR (target_role IN (${rolePlaceholders}, 'all', 'all_staff'))
        ORDER BY created_at DESC 
        LIMIT 50
      `;
      const [rows] = await db.query(query, [userId, ...rolesArray]);
      return res.json(rows);
    }

    // For Academic Staff (HOD, Class Coordinator, Faculty):
    if (effectiveDept && effectiveDept.trim() !== '') {
      // Map department aliases so staff only receive notices for their related department
      const deptAliases = [effectiveDept.trim()];
      const depLower = effectiveDept.trim().toLowerCase();

      if (depLower.includes('computer') || depLower === 'cse') {
        deptAliases.push('Computer Science and Engineering', 'CSE', 'Computer Science & Engineering');
      } else if (depLower.includes('information') || depLower === 'it') {
        deptAliases.push('Information Technology', 'IT');
      } else if (depLower.includes('electronic') || depLower === 'ece') {
        deptAliases.push('Electronics and Communication Engineering', 'ECE', 'Electronics & Communication Engineering');
      } else if (depLower.includes('electrical') || depLower === 'eee') {
        deptAliases.push('Electrical and Electronics Engineering', 'EEE', 'Electrical & Electronics Engineering');
      } else if (depLower.includes('mechanical') || depLower === 'mech') {
        deptAliases.push('Mechanical Engineering', 'MECH', 'Mech');
      } else if (depLower.includes('civil')) {
        deptAliases.push('Civil Engineering', 'CIVIL', 'Civil');
      } else if (depLower.includes('intelligence') || depLower.includes('ai') || depLower.includes('data')) {
        deptAliases.push('Artificial Intelligence and Data Science', 'AI&DS', 'AIDS', 'AI & DS', 'AD');
      } else if (depLower.includes('science') || depLower.includes('humanities') || depLower.includes('first year') || depLower === 's&h') {
        deptAliases.push('Science and Humanities', 'S&H', 'First Year', 'Science & Humanities');
      }

      const uniqueAliases = Array.from(new Set(deptAliases));
      const aliasPlaceholders = uniqueAliases.map(() => '?').join(', ');

      // STRICT DEPARTMENT ISOLATION:
      // 1. Direct messages to this user (target_id = userId)
      // 2. Global college-wide broadcasts with NO target_id and NO department restriction
      // 3. Department-scoped role notices with NO target_id matching this user's department
      // Targeted private notifications (target_id IS NOT NULL) are NEVER exposed to other users!
      const query = `
        SELECT * FROM notifications 
        WHERE (target_id = ? OR (? = 'FAC002' AND target_id = 'S_CHITRA')) 
           OR ((target_id IS NULL OR target_id = '') AND target_role IN ('all', 'all_staff') AND (target_department IS NULL OR target_department = ''))
           OR ((target_id IS NULL OR target_id = '') AND target_role IN (${rolePlaceholders}, 'all', 'all_staff') AND target_department IN (${aliasPlaceholders}))
        ORDER BY created_at DESC 
        LIMIT 50
      `;

      const params = [userId, userId, ...rolesArray, ...uniqueAliases];
      const [rows] = await db.query(query, params);
      return res.json(rows);
    } else {
      // If no department specified, only personal messages and non-targeted global broadcasts
      const query = `
        SELECT * FROM notifications 
        WHERE (target_id = ? OR (? = 'FAC002' AND target_id = 'S_CHITRA')) 
           OR ((target_id IS NULL OR target_id = '') AND target_role IN ('all', 'all_staff') AND (target_department IS NULL OR target_department = ''))
        ORDER BY created_at DESC 
        LIMIT 50
      `;
      const [rows] = await db.query(query, [userId, userId]);
      return res.json(rows);
    }
  } catch (err) {
    console.error('GET /notifications error:', err);
    res.status(500).json({ error: 'Failed to fetch notifications.' });
  }
});

// Helper: Validate notification link to prevent XSS/open-redirect schemes (e.g. javascript:, data:, //)
function isSafeNotificationLink(rawLink) {
  if (rawLink === undefined || rawLink === null || rawLink === '') return true;
  if (typeof rawLink !== 'string') return false;
  const trimmed = rawLink.trim();
  if (!trimmed) return true;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  const lower = trimmed.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('data:') || lower.includes('vbscript:')) return false;
  return true;
}

// Helper: Resolve verified caller identity, leadership flag, and active HOD appointment
async function resolveNotificationCaller(req) {
  const authUser = getAuthenticatedUser(req);
  if (!authUser || !authUser.id) {
    const err = new Error('Authentication required.');
    err.status = 401;
    throw err;
  }
  const staff = await resolveActingStaff(db, authUser.id, authUser.pwf);
  if (!staff) {
    const err = new Error('Unauthorized: User not found in staff registry.');
    err.status = 403;
    throw err;
  }
  const callerId = String(staff.id) === 'S_CHITRA' ? 'FAC002' : String(staff.id);
  const callerRole = String(staff.role || '').toLowerCase().trim();
  const isLeadership = ['admin', 'principal', 'vice_principal'].includes(callerRole);
  const deptCanonical = canonicalizeDepartment(staff.department);
  let isAppointedHod = false;
  let isVerifiedCoordinator = false;
  if (!isLeadership && deptCanonical) {
    const activeHod = await getActiveDepartmentHod(db, deptCanonical);
    isAppointedHod = Boolean(activeHod && callerId === String(activeHod.id));
  }
  if (!isLeadership) {
    isVerifiedCoordinator = await resolveIsClassCoordinator(staff, callerRole);
  }
  return { staff, callerId, callerRole, isLeadership, deptCanonical, isAppointedHod, isVerifiedCoordinator };
}

// Helper: Check whether verified caller is an authorized recipient of a notification row.
// Private notifications (non-empty target_id) are strictly restricted to that recipient only.
function isAuthorizedNotificationRecipient(notif, caller) {
  const rawTargetId = notif.target_id ? String(notif.target_id).trim() : '';
  const canonicalNotifTargetId = rawTargetId === 'S_CHITRA' ? 'FAC002' : rawTargetId;

  if (canonicalNotifTargetId) {
    return canonicalNotifTargetId === caller.callerId;
  }

  // Broadcast notification (no target_id)
  if (caller.isLeadership) {
    return true;
  }

  const notifRole = String(notif.target_role || 'all').toLowerCase().trim();
  const notifDept = String(notif.target_department || '').trim();

  // Role check (terminated HODs with isAppointedHod=false cannot access 'hod' broadcasts)
  let roleMatches = false;
  if (notifRole === 'all' || notifRole === 'all_staff') {
    roleMatches = true;
  } else if (notifRole === 'hod') {
    roleMatches = caller.isAppointedHod;
  } else if (notifRole === 'class_coordinator') {
    roleMatches = caller.isVerifiedCoordinator;
  } else if (notifRole === 'faculty' || notifRole === 'staff') {
    roleMatches = ['faculty', 'staff', 'class_coordinator', 'hod'].includes(caller.callerRole) || caller.isAppointedHod || caller.isVerifiedCoordinator;
  }
  if (!roleMatches) return false;

  // Department check
  if (!notifDept) {
    return notifRole === 'all' || notifRole === 'all_staff';
  }
  const notifDeptCanonical = canonicalizeDepartment(notifDept);
  if (caller.deptCanonical && notifDeptCanonical) {
    return caller.deptCanonical === notifDeptCanonical;
  }
  return caller.staff.department && notifDept.toLowerCase() === String(caller.staff.department).trim().toLowerCase();
}

// ─────────────────────────────────────────────────────────────
// POST /api/notifications
// Create a new notification (strictly authenticated & role-scoped)
// ─────────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const caller = await resolveNotificationCaller(req);
    const { target_role, target_department, target_id, title, message, link } = req.body;

    if (!title || !message) {
      return res.status(400).json({ error: 'Title and message are required.' });
    }
    if (!isSafeNotificationLink(link)) {
      return res.status(400).json({ error: 'Invalid notification link: only safe relative application paths are permitted.' });
    }

    const rawTargetId = target_id ? String(target_id).trim() : '';
    const canonicalTargetId = rawTargetId === 'S_CHITRA' ? 'FAC002' : rawTargetId;
    const reqRole = target_role ? String(target_role).toLowerCase().trim() : '';
    const reqDept = target_department ? String(target_department).trim() : '';

    let finalTargetRole = 'all';
    let finalTargetDept = null;
    let finalTargetId = null;

    if (caller.isLeadership) {
      finalTargetRole = reqRole || 'all';
      finalTargetDept = reqDept || null;
      finalTargetId = canonicalTargetId || null;
    } else if (caller.isAppointedHod) {
      // Active HOD may only target their own department (never college-wide or leadership roles)
      if (['admin', 'principal', 'vice_principal', 'all', 'all_staff'].includes(reqRole) && !canonicalTargetId) {
        return res.status(403).json({ error: 'Forbidden: HODs cannot send college-wide or leadership broadcasts.' });
      }
      if (reqDept) {
        const reqDeptCanonical = canonicalizeDepartment(reqDept);
        if (!caller.deptCanonical || reqDeptCanonical !== caller.deptCanonical) {
          return res.status(403).json({ error: 'Forbidden: HODs cannot target another department.' });
        }
      }
      if (canonicalTargetId && canonicalTargetId !== caller.callerId) {
        const [targetRows] = await db.execute('SELECT id, department FROM staffs WHERE id = ? LIMIT 1', [canonicalTargetId]);
        if (!targetRows.length || canonicalizeDepartment(targetRows[0].department) !== caller.deptCanonical) {
          return res.status(403).json({ error: 'Forbidden: HODs can only target staff within their own department.' });
        }
      }
      finalTargetRole = reqRole && !['admin', 'principal', 'vice_principal', 'all', 'all_staff'].includes(reqRole)
        ? reqRole
        : 'faculty';
      finalTargetDept = caller.staff.department || reqDept || null;
      finalTargetId = canonicalTargetId || null;
    } else {
      // Regular faculty / staff / relieved HOD: strictly self-targeted test notifications only
      if (!canonicalTargetId || canonicalTargetId !== caller.callerId) {
        return res.status(403).json({ error: 'Forbidden: Regular staff can only create self-targeted notifications.' });
      }
      if (reqRole && ['admin', 'principal', 'vice_principal', 'hod', 'all', 'all_staff'].includes(reqRole)) {
        return res.status(403).json({ error: 'Forbidden: You are not authorized to target privileged or broadcast roles.' });
      }
      if (reqDept && caller.deptCanonical && canonicalizeDepartment(reqDept) !== caller.deptCanonical) {
        return res.status(403).json({ error: 'Forbidden: You cannot target another department.' });
      }
      finalTargetRole = caller.callerRole === 'hod' ? 'faculty' : (caller.callerRole || 'faculty');
      finalTargetDept = caller.staff.department || null;
      finalTargetId = caller.callerId;
    }

    const safeLink = link && typeof link === 'string' && link.trim() ? link.trim() : '/dashboard';
    const [result] = await db.execute(
      `INSERT INTO notifications (target_role, target_department, target_id, title, message, link, is_read)
       VALUES (?, ?, ?, ?, ?, ?, FALSE)`,
      [finalTargetRole, finalTargetDept, finalTargetId, title, message, safeLink]
    );

    res.json({ success: true, id: result.insertId });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('POST /notifications error:', err);
    res.status(500).json({ error: 'Failed to create notification.' });
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/notifications/:id/read
// Mark a notification as read (strictly authenticated & recipient-verified)
// ─────────────────────────────────────────────────────────────
router.put('/:id/read', async (req, res) => {
  try {
    const caller = await resolveNotificationCaller(req);
    const { id } = req.params;
    const [rows] = await db.execute(
      'SELECT id, target_role, target_department, target_id FROM notifications WHERE id = ? LIMIT 1',
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Notification not found.' });
    }
    if (!isAuthorizedNotificationRecipient(rows[0], caller)) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to modify this notification.' });
    }

    await db.execute('UPDATE notifications SET is_read = TRUE WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('PUT /notifications/:id/read error:', err);
    res.status(500).json({ error: 'Failed to mark notification read.' });
  }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/notifications/:id
// Delete a notification (strictly authenticated & ownership/scope-verified)
// ─────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res) => {
  try {
    const caller = await resolveNotificationCaller(req);
    const { id } = req.params;
    const notifId = parseInt(id, 10);
    if (!Number.isInteger(notifId) || notifId <= 0) {
      return res.status(400).json({ error: 'Invalid notification ID.' });
    }

    const [rows] = await db.execute(
      'SELECT id, target_role, target_department, target_id FROM notifications WHERE id = ? LIMIT 1',
      [notifId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Notification not found.' });
    }
    if (!isAuthorizedNotificationRecipient(rows[0], caller)) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to delete this notification.' });
    }

    await db.execute('DELETE FROM notifications WHERE id = ?', [notifId]);
    res.json({ success: true });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('DELETE /notifications/:id error:', err);
    res.status(500).json({ error: 'Failed to delete notification: ' + err.message });
  }
});

export default router;
