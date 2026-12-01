/**
 * Single Shared Canonical Attendance Mark Calculation Source
 * 
 * Rules (Anna University & 2025 Autonomous Regulation):
 *  >= 95% -> 5 marks
 *  90% to 94% -> 3 marks
 *  85% to 89% -> 2 marks
 *  80% to 84% -> 1 mark
 *  < 80%     -> 0 marks
 * 
 * Used identically across:
 * 1. MarksEntry display (MarksRow / MarksTable)
 * 2. Report Preview (ReportPreviewModal)
 * 3. PDF Generator (pdfReportGenerator)
 * 4. Excel Generator (excelReportGenerator)
 * 5. API Response Adapter (api.js / backend marks.js)
 */

export const calculateAttendanceMark = (pct) => {
  const p = Math.round(Number(pct) || 0);
  if (p >= 95) return 5;
  if (p >= 90) return 3;
  if (p >= 85) return 2;
  if (p >= 80) return 1;
  return 0; // Below 80% is 0 mark
};

const hasExplicitHours = (val) => {
  if (val === undefined || val === null || val === '') return false;
  const parsed = Number(val);
  return Number.isFinite(parsed);
};

export const computeAttendancePercentage = ({
  rawHours = 0,
  totalHours = 30,
  assessmentMode = 'internal1',
  int1Hours,
  int2Hours
}) => {
  const isInternal2 = String(assessmentMode || '').toLowerCase().trim() === 'internal2';
  const targetSplit = isInternal2 ? int2Hours : int1Hours;

  let resolvedMax;
  if (hasExplicitHours(targetSplit)) {
    resolvedMax = parseInt(targetSplit, 10);
  } else if (hasExplicitHours(totalHours)) {
    resolvedMax = parseInt(totalHours, 10);
  } else {
    resolvedMax = 30;
  }

  if (!Number.isFinite(resolvedMax) || resolvedMax <= 0) return 0;

  const parsedAttd = parseInt(rawHours, 10);
  if (!Number.isFinite(parsedAttd) || parsedAttd <= 0) return 0;

  const capped = Math.min(resolvedMax, parsedAttd);
  return Math.min(100, Math.round((capped / resolvedMax) * 100));
};

export const computeStudentAttendanceMark = (params) => {
  const pct = computeAttendancePercentage(params);
  return calculateAttendanceMark(pct);
};

/**
 * Resolves the attendance mark for a specific student.
 * 
 * Rules:
 * 1. If attended hours are entered/present (even 0), calculate the canonical mark based on attendance %.
 *    This ensures that live inputs or loaded hours always compute correctly (e.g. 30/30 -> 5 marks).
 * 2. If no attended hours are present in state, fall back to backend saved mark (if valid and > 0).
 */
export const resolveAttendanceMark = (studentId, {
  attendanceMarks = {},
  attendanceData = {},
  totalHours = 30,
  assessmentMode = 'internal1',
  int1AttendanceData = {},
  int1Hours = 30,
  int2Hours = 30,
  labHours = 0,
  labData = {}
} = {}) => {
  const sIdStr = String(studentId || '');
  const rawHoursVal = attendanceData?.[studentId] ?? attendanceData?.[sIdStr];

  // 1. If attended hours are entered or loaded in attendanceData, compute canonically (independent per assessment):
  if (rawHoursVal !== undefined && rawHoursVal !== '' && rawHoursVal !== null) {
    const parsedHours = parseInt(rawHoursVal, 10);
    const rawHours = Number.isFinite(parsedHours) ? parsedHours : 0;

    return computeStudentAttendanceMark({
      rawHours,
      totalHours,
      assessmentMode,
      int1Hours,
      int2Hours
    });
  }

  // 2. If no attended hours are present in state, fall back to backend saved mark:
  if (attendanceMarks) {
    const saved = attendanceMarks[studentId] ?? attendanceMarks[sIdStr];
    if (saved !== undefined && saved !== null && !isNaN(parseFloat(saved))) {
      return parseFloat(saved);
    }
  }

  return 0;
};
