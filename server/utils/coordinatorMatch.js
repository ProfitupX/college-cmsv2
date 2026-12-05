/**
 * Shared class-in-charge / coordinator matching helpers.
 * Extracted to avoid circular imports between auth.js and marks.js while
 * keeping login context resolution and route authorization consistent.
 */

export function canonicalizePersonName(rawName) {
  if (!rawName || typeof rawName !== 'string') return '';
  let trimmed = rawName.trim();
  if (!trimmed) return '';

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
 * Enforces strict authorization: exact Staff ID matching is preferred, or exact
 * title-stripped and designation-stripped full name matching (minimum 4 chars).
 * Short-name substring matching is disabled to prevent false-positive matches
 * (e.g. 2-char short_name "NT" matching inside "Dr.P.Anto Christy").
 */
export function isStaffClassIncharge(targetClass, staff, options = {}) {
  if (!targetClass || !staff) return false;

  const staffId = (staff.id !== undefined && staff.id !== null) ? String(staff.id).trim().toLowerCase() : '';
  const staffNameCanonical = canonicalizePersonName(staff.name);
  const allStaffs = Array.isArray(options?.allStaffs) ? options.allStaffs : null;

  const checkMatch = (rawCoord) => {
    if (!rawCoord || typeof rawCoord !== 'string') return false;
    const cleanCoord = rawCoord.trim();
    if (!cleanCoord) return false;

    // 1. Prefer Exact Staff ID match
    if (staffId && cleanCoord.toLowerCase() === staffId) return true;

    // If cleanCoord explicitly matches another staff member's ID, never fall back to name matching
    if (allStaffs && allStaffs.some(s => String(s?.id || '').trim().toLowerCase() === cleanCoord.toLowerCase())) {
      return false;
    }

    const coordCanonical = canonicalizePersonName(cleanCoord);
    // Deny short, partial, or ambiguous strings (require minimum 4 characters)
    if (!coordCanonical || !staffNameCanonical || coordCanonical.length < 4 || staffNameCanonical.length < 4) {
      return false;
    }

    // 2. Exact Title-Stripped and Designation-Stripped Full Name Match
    if (coordCanonical !== staffNameCanonical) return false;

    // 3. When staff directory context is provided, require unique normalized name resolution
    if (allStaffs) {
      const matchingStaffs = allStaffs.filter(s => canonicalizePersonName(s?.name) === coordCanonical);
      if (matchingStaffs.length !== 1) return false;
    }

    return true;
  };

  return checkMatch(targetClass.class_coordinator) || checkMatch(targetClass.asst_coordinator);
}
