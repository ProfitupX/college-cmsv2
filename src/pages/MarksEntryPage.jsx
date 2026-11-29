import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useMarks } from '../context/MarksContext';
import { classesAPI, subjectsAPI, studentsAPI, marksAPI, settingsAPI } from '../services/api';
import { resolveAttendanceMark } from '../utils/attendanceCalculator';
import { isPGClass, isPGSubject, getPGComponentPresets } from '../utils/pgRegulation2025';
import ComponentBuilder from '../components/MarksEntry/ComponentBuilder';
import MarksTable from '../components/MarksEntry/MarksTable';
import ClassSubjectSelector from '../components/MarksEntry/ClassSubjectSelector';
import {
  generateSubjectAnalysisPDF,
  generateClassAnalysisPDF,
  generateConsolidatedMarksPDF
} from '../services/pdfReportGenerator';
import DeclarationModal from '../components/Reports/DeclarationModal';
import ReportPreviewModal from '../components/Common/ReportPreviewModal';
import {
  exportSubjectMarksExcel,
  exportLaboratoryMarksExcel,
  exportOverallMarksExcel,
  exportSubjectAnalysisExcel,
  exportConsolidatedMarksExcel,
  exportClassAnalysisExcel
} from '../services/excelReportGenerator';
import { Save, RotateCcw, Download, AlertTriangle, AlertCircle, CheckCircle, CheckCircle2, Loader, Lock, Key, Clock, UserCheck } from 'lucide-react';
import styles from './MarksEntryPage.module.css';

const isFirstYearUGClass = (targetClass, fallbackName = '', fallbackId = '') => {
  const c = targetClass;
  const rawYearLabel = String(c?.year_label || '').trim().toUpperCase();
  const semester = parseInt(c?.semester, 10);
  const clsName = String(c?.name || fallbackName || '').trim().toUpperCase();
  const clsId = String(c?.id || fallbackId || '').trim().toUpperCase();

  // Normalize year label (strip trailing YEAR, e.g. "II YEAR" -> "II", "I YEAR" -> "I")
  const normYear = rawYearLabel.replace(/\s+YEAR$/, '').trim();

  // 1. Strict negative exclusion: Higher years (II, III, IV) or higher semesters (3+) are NEVER first year
  // Inconsistent metadata guard: a class identified as II, III or IV Year must NEVER become first year
  // merely because its semester metadata is inconsistent or corrupted (e.g. sem=1 on a II Year class)
  const isHigherYearLabel = ['II', 'III', 'IV', '2', '3', '4'].includes(normYear) ||
    /\b(II|III|IV)\s+YEAR\b/i.test(rawYearLabel) ||
    /^(2ND|3RD|4TH)\b/i.test(rawYearLabel);
  const isHigherYearName = /\b(II|III|IV)\s+YEAR\b/i.test(clsName);
  const isHigherSemester = !isNaN(semester) && semester >= 3;

  if (isHigherYearLabel || isHigherYearName || isHigherSemester) {
    return false;
  }

  // 2. Strict positive first-year determination
  const isFirstYearLabel = ['I', '1'].includes(normYear) ||
    /\bI\s+YEAR\b/i.test(rawYearLabel) ||
    /^1ST\b/i.test(rawYearLabel);
  const isFirstSemester = !isNaN(semester) && (semester === 1 || semester === 2);
  const isSHClassId = clsId.startsWith('C_SH_');
  const isFirstYearName = /^\s*I\b/i.test(clsName) || /\bI\s+YEAR\b/i.test(clsName);

  if (isFirstYearLabel || isFirstSemester || isSHClassId || isFirstYearName) {
    return true;
  }

  return false;
};

const isSubjectAssignedToUser = (s, currentUser, targetClass = null) => {
  if (!s || !currentUser) return false;
  if (currentUser.role === 'admin') return true;
  const sFacId = String(s.faculty_id || '');
  const uId = String(currentUser.id || '');
  const uEmpId = String(currentUser.employeeId || '');
  const matchFacultyId = Boolean(sFacId && (sFacId === uId || sFacId === uEmpId));
  const matchFacultyName = Boolean(s.faculty_name && currentUser.name && s.faculty_name.toLowerCase().trim() === currentUser.name.toLowerCase().trim());
  const matchAssignedId = (currentUser.assignedSubjectIds || []).map(String).includes(String(s.id));
  const matchAssignedList = (currentUser.assignedSubjects || []).some(as => as && (
    String(as.id) === String(s.id) ||
    (as.code && s.code && as.code === s.code && String(as.class_id) === String(s.class_id))
  ));
  const coordIds = [
    ...(currentUser.coordinatedClasses || []).map(c => typeof c === 'object' ? String(c.id) : String(c)),
    currentUser.coordinatedClassId ? String(currentUser.coordinatedClassId) : null,
    currentUser.class_coordinator_id ? String(currentUser.class_coordinator_id) : null
  ].filter(Boolean);
  const matchCoordinatedClass = Boolean(s.class_id && coordIds.includes(String(s.class_id)));

  if (matchFacultyId || matchFacultyName || matchAssignedId || matchAssignedList || matchCoordinatedClass) {
    return true;
  }

  // HOD Supervisory Authority:
  // HOD can supervise subjects within their department's domain, but NOT unrelated subjects in outside classes
  if (currentUser.role === 'hod') {
    const norm = (d) => {
      if (!d) return '';
      const str = String(d).toLowerCase().trim();
      if (str.includes('artificial') || str.includes('data') || str.includes('aids') || str.includes('ai&ds') || str === 'ad') return 'aids';
      if (str.includes('information') || str === 'it') return 'it';
      if (str.includes('computer') || str === 'cse') return 'cse';
      if (str.includes('mech')) return 'mech';
      if (str.includes('civil')) return 'civil';
      if (str.includes('electrical') || str === 'eee') return 'eee';
      if (str.includes('electronic') || str === 'ece') return 'ece';
      if (str.includes('humanities') || str === 'sh' || str === 's&h' || (str.includes('science') && !str.includes('computer') && !str.includes('data'))) return 'sh';
      return str;
    };

    const userDeptNorm = norm(currentUser.department);
    const subDeptNorm = norm(s.department);
    const clsDeptNorm = norm(targetClass?.department || s.class_department);

    if (userDeptNorm === 'sh') {
      const clsNameUpper = String(targetClass?.name || s.class_name || '').toUpperCase();
      const clsIdUpper = String(targetClass?.id || s.class_id || '').toUpperCase();
      const isMechUG = clsNameUpper.includes('MECH') || clsNameUpper.includes('MECHANICAL');
      const isPG = !isMechUG && (
        clsNameUpper.includes('M.E.') ||
        clsNameUpper.includes('M.TECH') ||
        clsNameUpper.startsWith('ME ') ||
        clsIdUpper.startsWith('ME_') ||
        clsIdUpper.startsWith('ME-') ||
        clsIdUpper.startsWith('CL_179')
      );

      if (isPG) return false;

      const isFirstYear = isFirstYearUGClass(targetClass, s.class_name, s.class_id);
      if (!isFirstYear) return false;

      // Legitimate First-Year UG supervisory authorization:
      // S&H HOD can supervise:
      // 1. All subjects belonging to Science and Humanities department in First-Year UG classes
      // 2. All subjects within First-Year S&H-owned classes (C_SH_* or department 'Science and Humanities')
      // S&H HOD cannot access unrelated engineering subjects in engineering classes.
      const isSHClass = (clsDeptNorm === 'sh' || clsIdUpper.startsWith('C_SH_'));
      const isSHSubject = (subDeptNorm === 'sh');

      if (isSHSubject || isSHClass) {
        return true;
      }
      return false;
    }

    // For Engineering HODs:
    if (userDeptNorm && (clsDeptNorm === userDeptNorm || subDeptNorm === userDeptNorm)) {
      return true;
    }
  }

  return false;
};

export default function MarksEntryPage() {
  const { user } = useAuth();
  const {
    activeRegulation,
    selectedClassId, selectedSubjectId,
    marksData, attendanceData, attendanceMarks, internalExamData, labData, totalHours, isDirty,
    setRegulation, setSelectionWithRegulation, setClass, setSubject, setClassAndSubject, setMark, setAttendance, setInternalExam, setLabData, setTotalHours, setSessionBulk, markSaved, clearMarks, clearSelection,
  } = useMarks();

  const isCorrectReg = activeRegulation === '2025';
  const effectiveClassId = isCorrectReg ? selectedClassId : '';
  const effectiveSubjectId = isCorrectReg ? selectedSubjectId : '';

  const location = useLocation();
  const navigate = useNavigate();

  // Remote data
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentError, setStudentError] = useState('');

  // UI & Lock state
  const [assessmentComponents, setAssessmentComponents] = useState([]);
  const [saved, setSaved] = useState(false);
  const [assessmentMode, setAssessmentMode] = useState('internal1');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [isComponentsDirty, setIsComponentsDirty] = useState(false);
  const [reportType, setReportType] = useState('theory_marks');
  const [int1AttendanceData, setInt1AttendanceData] = useState({});
  const [selectedComponentId, setSelectedComponentId] = useState(null);

  // Lock / Unlock Request State
  const [currentSession, setCurrentSession] = useState(null);
  const [remedialAction, setRemedialAction] = useState('');
  const [sessionStatus, setSessionStatus] = useState('draft'); // draft | locked | unlock_requested | unlocked
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');
  const [declarationModalOpen, setDeclarationModalOpen] = useState(false);
  const [reportPreviewOpen, setReportPreviewOpen] = useState(false);
  const [pdfPayload, setPdfPayload] = useState(null);
  const [previewDeclarationData, setPreviewDeclarationData] = useState(null);
  const [submittingUnlock, setSubmittingUnlock] = useState(false);
  const [liveSaveStatus, setLiveSaveStatus] = useState(''); // 'saving', 'saved', 'error', ''
  const [examDate, setExamDate] = useState('');
  const [isDateDirty, setIsDateDirty] = useState(false);
  const autoSaveTimerRef = useRef(null);

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const rawClassId = location.state?.classId || location.state?.class_id || searchParams.get('classId') || searchParams.get('class_id') || sessionStorage.getItem('last_classId_2025');
    const rawSubjectId = location.state?.subjectId || location.state?.subject_id || searchParams.get('subjectId') || searchParams.get('subject_id') || sessionStorage.getItem('last_subjectId_2025');
    const targetSession = location.state?.sessionLabel || location.state?.session_label || searchParams.get('session') || searchParams.get('sessionLabel') || sessionStorage.getItem('last_session_2025');

    const targetClassId = (rawClassId && rawClassId !== 'undefined' && rawClassId !== 'null') ? String(rawClassId) : '';
    const targetSubjectId = (rawSubjectId && rawSubjectId !== 'undefined' && rawSubjectId !== 'null') ? String(rawSubjectId) : '';

    if (targetClassId && targetSubjectId) {
      if (setSelectionWithRegulation) {
        setSelectionWithRegulation({ regulation: '2025', classId: targetClassId, subjectId: targetSubjectId });
      } else {
        setRegulation('2025');
        setClassAndSubject(targetClassId, targetSubjectId);
      }
    } else {
      setRegulation('2025');
      if (targetClassId) setClass(targetClassId);
      if (targetSubjectId) setSubject(targetSubjectId);
    }
    if (targetSession) {
      setAssessmentMode(targetSession);
    }
  }, [location.state, location.search]);

  // Sync active selection to sessionStorage so reload/F5 preserves state
  useEffect(() => {
    if (effectiveClassId) {
      sessionStorage.setItem('last_classId_2025', String(effectiveClassId));
    }
    if (effectiveSubjectId) {
      sessionStorage.setItem('last_subjectId_2025', String(effectiveSubjectId));
    }
    if (assessmentMode) {
      sessionStorage.setItem('last_session_2025', assessmentMode);
    }
  }, [effectiveClassId, effectiveSubjectId, assessmentMode]);

  // ── Load classes on mount (2025 Regulation: I Year & II Year Autonomous classes, filtered by role) ────
  useEffect(() => {
    classesAPI.getAll()
      .then(allClasses => {
        const classList = Array.isArray(allClasses) ? allClasses.filter(Boolean) : [];
        let filtered = classList.filter(c =>
          c && (
            c.year_label === 'I' ||
            c.year_label === 'II' ||
            c.year_label === '1' ||
            c.year_label === '2' ||
            parseInt(c.semester) === 1 ||
            parseInt(c.semester) === 2 ||
            parseInt(c.semester) === 3 ||
            parseInt(c.semester) === 4 ||
            isPGClass(c)
          )
        );

        let allowedClassIds = null;
        if (user?.role === 'admin') {
          // Admin sees all 1st & 2nd year classes
        } else if (user?.role === 'hod') {
          // HOD sees department-owned classes PLUS personally assigned teaching/coordinating classes
          const norm = (d) => {
            if (!d) return '';
            const str = String(d).toLowerCase().trim();
            if (str.includes('artificial') || str.includes('data') || str.includes('aids') || str.includes('ai&ds') || str === 'ad') return 'aids';
            if (str.includes('information') || str === 'it') return 'it';
            if (str.includes('computer') || str === 'cse') return 'cse';
            if (str.includes('mech')) return 'mech';
            if (str.includes('civil')) return 'civil';
            if (str.includes('electrical') || str === 'eee') return 'eee';
            if (str.includes('electronic') || str === 'ece') return 'ece';
            if (str.includes('humanities') || str === 'sh' || str === 's&h' || (str.includes('science') && !str.includes('computer') && !str.includes('data'))) return 'sh';
            return str;
          };
          const uDeptNorm = norm(user?.department);

          const deptClassIds = classList.filter(c => {
            if (!c) return false;
            const cDeptNorm = norm(c.department);
            if (uDeptNorm === 'sh') {
              const clsNameUpper = String(c.name || '').toUpperCase();
              const clsIdUpper = String(c.id || '').toUpperCase();
              const isMechUG = clsNameUpper.includes('MECH') || clsNameUpper.includes('MECHANICAL');
              const isPG = !isMechUG && (
                clsNameUpper.includes('M.E.') ||
                clsNameUpper.includes('M.TECH') ||
                clsNameUpper.startsWith('ME ') ||
                clsIdUpper.startsWith('ME_') ||
                clsIdUpper.startsWith('ME-') ||
                clsIdUpper.startsWith('CL_179')
              );
              const isFirstYear = isFirstYearUGClass(c, c.name, c.id);
              const isSHClass = (cDeptNorm === 'sh' || clsIdUpper.startsWith('C_SH_'));
              return isSHClass && isFirstYear && !isPG;
            }
            return cDeptNorm && uDeptNorm && cDeptNorm === uDeptNorm;
          }).map(c => String(c.id));

          const teachIds = (user?.teachingClasses || []).map(c => c && String(c.id));
          const assignedClassIds = (user?.assignedSubjects || []).map(s => s && String(s.class_id));
          const coordClassIds = [
            ...(user?.coordinatedClasses || []).map(c => typeof c === 'object' ? String(c.id) : String(c)),
            user?.coordinatedClassId ? String(user.coordinatedClassId) : null,
            user?.class_coordinator_id ? String(user.class_coordinator_id) : null
          ].filter(Boolean);

          allowedClassIds = Array.from(new Set([...deptClassIds, ...teachIds, ...assignedClassIds, ...coordClassIds]));
          filtered = filtered.filter(c => c && (
            allowedClassIds.includes(String(c.id)) ||
            String(c.class_coordinator || '') === String(user?.id || '') ||
            String(c.asst_coordinator || '') === String(user?.id || '')
          ));
        } else {
          const teachIds = (user?.teachingClasses || []).map(c => c && String(c.id));
          const assignedClassIds = (user?.assignedSubjects || []).map(s => s && String(s.class_id));
          const coordClassIds = [
            ...(user?.coordinatedClasses || []).map(c => typeof c === 'object' ? String(c.id) : String(c)),
            user?.coordinatedClassId ? String(user.coordinatedClassId) : null,
            user?.class_coordinator_id ? String(user.class_coordinator_id) : null
          ].filter(Boolean);
          allowedClassIds = Array.from(new Set([...teachIds, ...assignedClassIds, ...coordClassIds]));
          filtered = filtered.filter(c => c && (
            allowedClassIds.includes(String(c.id)) ||
            String(c.class_coordinator || '') === String(user?.id || '') ||
            String(c.asst_coordinator || '') === String(user?.id || '')
          ));
        }

        // Guarantee target class from redirect is available in classes list for HoD/Staff
        const searchParams = new URLSearchParams(location.search);
        const rawTargetClass = location.state?.classId || location.state?.class_id || searchParams.get('classId') || searchParams.get('class_id') || sessionStorage.getItem('last_classId_2025');
        const targetClassId = (rawTargetClass && rawTargetClass !== 'undefined' && rawTargetClass !== 'null') ? String(rawTargetClass) : '';

        if (targetClassId) {
          const matchedTarget = classList.find(c => c && String(c.id) === String(targetClassId));
          if (matchedTarget && (user?.role === 'admin' || (allowedClassIds && allowedClassIds.includes(String(targetClassId))))) {
            if (!filtered.some(c => c && String(c.id) === String(targetClassId))) {
              filtered = [...filtered, matchedTarget];
            }
          }
        }

        const yearWeight = { 'IV': 1, 'III': 2, 'II': 3, 'I': 4 };
        filtered.sort((a, b) => {
          if (!a || !b) return 0;
          const wA = yearWeight[a.year_label] || (a.name?.includes('IV') ? 1 : a.name?.includes('III') ? 2 : a.name?.includes('II') ? 3 : 4);
          const wB = yearWeight[b.year_label] || (b.name?.includes('IV') ? 1 : b.name?.includes('III') ? 2 : b.name?.includes('II') ? 3 : 4);
          if (wA !== wB) return wA - wB;
          return (a.name || '').localeCompare(b.name || '');
        });

        setClasses(filtered);
      })
      .catch(() => setClasses([]))
      .finally(() => setLoading(false));
  }, [user]);

  // Ensure stale classes are cleanly removed on regulation switch without refresh
  useEffect(() => {
    if (classes.length > 0 && effectiveClassId) {
      const isValid = classes.some(c => c && String(c.id) === String(effectiveClassId));
      const searchParams = new URLSearchParams(location.search);
      const targetClassId = location.state?.classId || location.state?.class_id || searchParams.get('classId') || searchParams.get('class_id');
      if (!isValid && !targetClassId) {
        clearSelection();
      }
    }
  }, [classes, effectiveClassId]);

  // ── Load subjects when class changes ──────────────────────
  useEffect(() => {
    if (!effectiveClassId) { setSubjects([]); return; }
    subjectsAPI.getByClass(effectiveClassId).then((allSubs) => {
      const subsList = Array.isArray(allSubs) ? allSubs.filter(Boolean) : [];
      const targetClass = (classes || []).find(c => c && String(c.id) === String(effectiveClassId));
      let visibleSubs = subsList;
      if (user?.role !== 'admin') {
        visibleSubs = subsList.filter(s => isSubjectAssignedToUser(s, user, targetClass));
      }

      // Restore target subject reliably from incoming state, query params, or existing selection
      const searchParams = new URLSearchParams(location.search);
      const rawTargetSub = location.state?.subjectId || location.state?.subject_id || searchParams.get('subjectId') || searchParams.get('subject_id') || effectiveSubjectId || sessionStorage.getItem('last_subjectId_2025');
      const targetSubId = (rawTargetSub && rawTargetSub !== 'undefined' && rawTargetSub !== 'null') ? String(rawTargetSub) : '';

      if (targetSubId) {
        const matched = subsList.find(s => s && String(s.id) === String(targetSubId));
        if (matched && (user?.role === 'admin' || isSubjectAssignedToUser(matched, user, targetClass))) {
          if (!visibleSubs.some(s => s && String(s.id) === String(targetSubId))) {
            visibleSubs = [...visibleSubs, matched];
          }
        }
      }

      setSubjects(visibleSubs);

      if (targetSubId && visibleSubs.some(s => s && String(s.id) === String(targetSubId))) {
        if (String(targetSubId) !== String(selectedSubjectId)) {
          setSubject(targetSubId);
        }
      } else if (visibleSubs.length > 0 && !visibleSubs.some(s => s && String(s.id) === String(selectedSubjectId))) {
        setSubject(visibleSubs[0].id);
      } else if (visibleSubs.length === 0) {
        setSubject('');
      }
    }).catch(() => setSubjects([]));
  }, [effectiveClassId, user, selectedSubjectId]);

  // ── Load students when class or subject changes ───────
  useEffect(() => {
    if (!effectiveClassId) {
      setStudents([]);
      setStudentError('');
      setStudentsLoading(false);
      return;
    }

    // A selected subject is required to verify subject faculty assignment and prevent premature 403s
    if (!effectiveSubjectId) {
      setStudents([]);
      setStudentError('');
      setStudentsLoading(false);
      return;
    }

    setStudentsLoading(true);
    setStudentError('');

    studentsAPI.getByClass(effectiveClassId, effectiveSubjectId)
      .then(allStudents => {
        setStudents(Array.isArray(allStudents) ? allStudents.filter(Boolean) : []);
        setStudentError('');
      })
      .catch(err => {
        setStudents([]);
        const errMsg = err?.error || err?.message || 'Failed to load students for this class.';
        setStudentError(errMsg);
      })
      .finally(() => {
        setStudentsLoading(false);
      });
  }, [effectiveClassId, effectiveSubjectId]);

  const selectedClass = (classes || []).find((c) => c && String(c.id) === String(effectiveClassId));
  const selectedSubject = (subjects || []).find((s) => s && String(s.id) === String(effectiveSubjectId));
  const isPG = Boolean(
    isPGClass(selectedClass) ||
    isPGClass(effectiveClassId) ||
    isPGSubject(selectedSubject, selectedClass)
  );
  const pgConfig = isPG ? getPGComponentPresets(selectedSubject?.type) : null;
  const dynamicCiaMax = isPG ? (pgConfig?.ciaMax || 40) : 95;
  const isPureLab = !isPG && Boolean(selectedSubject && (
    selectedSubject.type === 'Practical' ||
    selectedSubject.type === 'Laboratory' ||
    selectedSubject.type === 'Lab' ||
    (selectedSubject.name?.toLowerCase().includes('laboratory') && !['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(selectedSubject?.type))
  ));

  useEffect(() => {
    if (isPureLab) {
      setReportType('lab_marks_only');
    } else if (['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(selectedSubject?.type)) {
      setReportType('theory_cum_lab_marks');
    } else {
      setReportType('theory_marks');
    }
  }, [isPureLab, selectedSubject?.type]);

  // Synchronize custom admin LTPC splits and hours allocation in real-time
  useEffect(() => {
    if (!effectiveSubjectId) return;
    settingsAPI.getSubjectAllocation(effectiveSubjectId).then((alloc) => {
      if (alloc) {
        const i1 = alloc.int1 !== undefined && alloc.int1 !== null ? alloc.int1 : alloc.int1_hours;
        const i2 = alloc.int2 !== undefined && alloc.int2 !== null ? alloc.int2 : alloc.int2_hours;
        const lb = alloc.lab !== undefined && alloc.lab !== null ? alloc.lab : alloc.lab_hours;
        const tot = alloc.total !== undefined && alloc.total !== null ? alloc.total : alloc.total_hours;

        setSubjects((prev) =>
          prev.map((s) => {
            if (String(s.id) === String(effectiveSubjectId) || String(s.code) === String(alloc.code) || String(s.code) === String(effectiveSubjectId)) {
              return {
                ...s,
                int1_hours: (s.int1_hours !== null && s.int1_hours !== undefined && s.int1_hours !== '') ? s.int1_hours : (i1 !== undefined && i1 !== null ? parseInt(i1, 10) : s.int1_hours),
                int2_hours: (s.int2_hours !== null && s.int2_hours !== undefined && s.int2_hours !== '') ? s.int2_hours : (i2 !== undefined && i2 !== null ? parseInt(i2, 10) : s.int2_hours),
                lab_hours: (s.lab_hours !== null && s.lab_hours !== undefined && s.lab_hours !== '') ? s.lab_hours : (lb !== undefined && lb !== null ? parseInt(lb, 10) : s.lab_hours),
                total_hours: (s.total_hours !== null && s.total_hours !== undefined && s.total_hours !== '') ? s.total_hours : (tot !== undefined && tot !== null ? parseInt(tot, 10) : s.total_hours),
              };
            }
            return s;
          })
        );

        const targetHours = assessmentMode === 'internal2' ? i2 : i1;
        if (targetHours && parseInt(targetHours, 10) > 0) {
          setTotalHours(parseInt(targetHours, 10));
          setSessionBulk((prev) => ({ ...prev, totalHours: parseInt(targetHours, 10) }));
        }
      }
    }).catch(() => { });
  }, [effectiveSubjectId, assessmentMode]);

  // ── Load existing session when subject or mode changes ────────
  useEffect(() => {
    if (!effectiveClassId || !effectiveSubjectId || !user?.id) {
      setCurrentSession(null);
      setSessionStatus('draft');
      setAssessmentComponents([]);
      setRemedialAction('');
      setExamDate('');
      setIsDateDirty(false);
      setSaved(false);
      setIsComponentsDirty(false);
      return;
    }

    setLoading(true);

    const searchParams = new URLSearchParams(location.search);
    const rawSessionId = location.state?.loadSessionId || searchParams.get('sessionId');
    const targetSessionId = (rawSessionId && rawSessionId !== 'undefined' && rawSessionId !== 'null') ? rawSessionId : null;

    const fetchInt1Promise = (assessmentMode === 'internal2')
      ? marksAPI.getSessions({ classId: effectiveClassId, subjectId: effectiveSubjectId, sessionLabel: 'internal1' })
        .then((sessions) => {
          if (sessions && sessions.length > 0) return marksAPI.getSessionDetail(sessions[0].id);
          return null;
        })
        .then((detail) => (detail ? detail.attendance || {} : {}))
        .catch(() => ({}))
      : Promise.resolve({});

    fetchInt1Promise
      .then((int1Attd) => {
        setInt1AttendanceData(int1Attd);

        const fetchSession = targetSessionId
          ? marksAPI.getSessionDetail(targetSessionId).catch(() => null)
          : marksAPI.getSessions({ classId: effectiveClassId, subjectId: effectiveSubjectId, sessionLabel: assessmentMode })
            .then((sessions) => {
              if (sessions && sessions.length > 0) {
                return marksAPI.getSessionDetail(sessions[0].id);
              }
              return null;
            })
            .catch(() => null);

        return fetchSession
          .then((detail) => {
            if (detail && detail.session) {
              setCurrentSession(detail.session);
              setSessionStatus(detail.session.status || 'locked');
              if (detail.session.session_label && detail.session.session_label !== assessmentMode) {
                setAssessmentMode(detail.session.session_label);
              }
              const rawDate = detail.session.exam_date;
              setExamDate(rawDate ? String(rawDate).substring(0, 10) : '');

              const loadedComps = (detail.components || []).map((c) => ({
                uid: c.id,
                typeId: c.type_id,
                label: c.label,
                conductedMax: parseFloat(c.conducted_max) || 100,
                max: parseFloat(c.max_marks),
                icon: c.icon,
                color: c.color,
              }));
              setAssessmentComponents(loadedComps);

              const loadedMarks = {};
              (Array.isArray(detail.marks) ? detail.marks : []).forEach(m => {
                if (m && m.student_id) {
                  if (!loadedMarks[m.student_id]) loadedMarks[m.student_id] = {};
                  loadedMarks[m.student_id][m.component_id] = parseFloat(m.marks_obtained);
                }
              });

              const activeSub = subjects.find(s => s && String(s.id) === String(effectiveSubjectId)) || selectedSubject;
              const activeSplits = activeSub ? getHourSplits(activeSub.ltpc, activeSub.type, activeSub.total_hours) : { int1: 30, int2: 30 };
              const prescribed = assessmentMode === 'internal2'
                ? (activeSub?.int2_hours ?? activeSplits.int2 ?? 30)
                : (activeSub?.int1_hours ?? activeSplits.int1 ?? 30);
              const sessHours = parseInt(detail.session.total_hours, 10);
              const isSessionLocked = detail.session.status === 'locked' || detail.session.status === 'frozen';
              const hasAdminAllocation = (assessmentMode === 'internal2' ? activeSub?.int2_hours : activeSub?.int1_hours) > 0;
              const finalSessionHours = (isSessionLocked && sessHours > 0)
                ? sessHours
                : (hasAdminAllocation ? prescribed : ((sessHours > 0) ? sessHours : (prescribed > 0 ? prescribed : 30)));

              setSessionBulk({
                marks: loadedMarks,
                attendance: detail.attendance || {},
                attendanceMarks: detail.attendanceMarks || {},
                internalExam: detail.internalExam || {},
                labData: detail.labData || {},
                totalHours: finalSessionHours
              });
              setTotalHours(finalSessionHours);
              setRemedialAction(detail.session.remedial_action || '');
              setSaved(true);
              setIsComponentsDirty(false);
              setIsDateDirty(false);
            } else {
              setCurrentSession(null);
              setSessionStatus('draft');
              setAssessmentComponents([]);
              const activeSub = subjects.find(s => s && String(s.id) === String(effectiveSubjectId)) || selectedSubject;
              const activeSplits = activeSub ? getHourSplits(activeSub.ltpc, activeSub.type, activeSub.total_hours) : { int1: 30, int2: 30 };
              const prescribed = assessmentMode === 'internal2'
                ? (activeSub?.int2_hours ?? activeSplits.int2 ?? 30)
                : (activeSub?.int1_hours ?? activeSplits.int1 ?? 30);
              setSessionBulk({ marks: {}, attendance: {}, internalExam: {}, labData: {}, totalHours: prescribed });
              setTotalHours(prescribed);
              setRemedialAction('');
              setExamDate('');
              setSaved(false);
              setIsComponentsDirty(false);
              setIsDateDirty(false);
            }
          });
      })
      .catch((err) => console.error("Failed to load existing marks:", err))
      .finally(() => setLoading(false));
  }, [effectiveClassId, effectiveSubjectId, user?.id, subjects, assessmentMode]);
  const handlingFacultyName =
    currentSession?.staff_name ||
    location.state?.staffName ||
    selectedSubject?.faculty_name ||
    (user?.role === 'staff' || user?.role === 'faculty' ? user.name : 'Faculty Not Assigned');
  const handlingFacultyDesig =
    currentSession?.staff_designation ||
    location.state?.staffDesignation ||
    selectedSubject?.faculty_designation ||
    (user?.role === 'staff' || user?.role === 'faculty' ? user.designation : '');
  const totalMax = (assessmentComponents || []).filter(Boolean).reduce((s, c) => s + (parseFloat(c?.max) || 0), 0);

  // Split hours based on LTPC total and subject type
  const getHourSplits = (ltpc, type, total) => {
    const cleanLtpc = String(ltpc || '').trim().replace(/[\s\-]+/g, '');
    let h = parseInt(total || 0, 10);
    if (h > 0 && h <= 10) h = h * 15;
    if (!h || h <= 0) h = 60;

    if (['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(type)) {
      if (cleanLtpc === '2023') return { int1: 15, int2: 15, lab: 30 };
      if (cleanLtpc === '2043') return { int1: 15, int2: 15, lab: 60 };
      if (cleanLtpc === '1022') return { int1: 15, int2: 15, lab: 15 };
      if (cleanLtpc === '3024') return { int1: 30, int2: 30, lab: 15 };
      if (cleanLtpc === '3045') return { int1: 30, int2: 30, lab: 45 };
      if (cleanLtpc === '1021') return { int1: 15, int2: 15, lab: 15 };
      return { int1: 30, int2: 30, lab: Math.max(0, h - 60) || 30 };
    }

    if (type === 'Theory') {
      if (cleanLtpc === '3104' || cleanLtpc === '3004') return { int1: 30, int2: 30, lab: 0 };
      if (cleanLtpc === '1001') return { int1: 7, int2: 8, lab: 0 };
      if (cleanLtpc === '3003' || cleanLtpc === '2103') return { int1: 25, int2: 20, lab: 0 };
      if (cleanLtpc === '2002') return { int1: 15, int2: 15, lab: 0 };
      if (h === 45) return { int1: 25, int2: 20, lab: 0 };
      if (h === 30) return { int1: 15, int2: 15, lab: 0 };
      if (h === 15) return { int1: 7, int2: 8, lab: 0 };
      return { int1: Math.ceil(h / 2), int2: Math.floor(h / 2), lab: 0 };
    }

    if (type === 'Practical' || type === 'Laboratory' || type === 'Lab') {
      if (cleanLtpc === '0042') return { int1: 30, int2: 30, lab: 0 };
      if (cleanLtpc === '1021') return { int1: 25, int2: 20, lab: 0 };
      if (cleanLtpc === '0041') return { int1: 30, int2: 30, lab: 0 };
      if (cleanLtpc === '0021') return { int1: 15, int2: 15, lab: 0 };
      if (h === 45) return { int1: 25, int2: 20, lab: 0 };
      if (h === 30) return { int1: 15, int2: 15, lab: 0 };
      return { int1: Math.ceil(h / 2), int2: Math.floor(h / 2), lab: 0 };
    }

    if (!h) return { int1: 30, int2: 30, lab: 0 };
    if (h === 60) return { int1: 30, int2: 30, lab: 0 };
    if (h === 45) return { int1: 25, int2: 20, lab: 0 };
    if (h === 30) return { int1: 15, int2: 15, lab: 0 };
    if (h === 15) return { int1: 7, int2: 8, lab: 0 };
    return { int1: Math.ceil(h / 2), int2: Math.floor(h / 2), lab: 0 };
  };

  const defaultSplits = selectedSubject ? getHourSplits(selectedSubject.ltpc, selectedSubject.type, selectedSubject.total_hours) : { int1: 30, int2: 30, lab: 0 };
  const int1Hours = (selectedSubject?.int1_hours !== null && selectedSubject?.int1_hours !== undefined && selectedSubject?.int1_hours !== '')
    ? parseInt(selectedSubject.int1_hours, 10)
    : (defaultSplits.int1 || 30);
  const int2Hours = (selectedSubject?.int2_hours !== null && selectedSubject?.int2_hours !== undefined && selectedSubject?.int2_hours !== '')
    ? parseInt(selectedSubject.int2_hours, 10)
    : (defaultSplits.int2 || 30);
  const labHours = (selectedSubject?.lab_hours !== null && selectedSubject?.lab_hours !== undefined && selectedSubject?.lab_hours !== '')
    ? parseInt(selectedSubject.lab_hours, 10)
    : (defaultSplits.lab || 0);

  // Auto-save removed: manual Save Draft requested to avoid network/latency dependency
  const handleSave = async (actionType = 'draft', isAutoSave = false) => {
    if (!user?.id) {
      setSaveErr('Authentication required: please log in to save marks.');
      return;
    }
    if (!effectiveSubjectId || !effectiveClassId) {
      setSaveErr('Cannot save marks: class or subject selection is missing.');
      return;
    }
    if (!isAutoSave) setSaving(true);
    setSaveErr('');
    try {
      const marksPayload = [];
      students.forEach((st) => {
        const m = marksData[st.id] || {};
        assessmentComponents.forEach((comp, idx) => {
          const val = m[comp.uid];
          marksPayload.push({
            studentId: st.id,
            componentIndex: idx,
            marksObtained: (val !== undefined && val !== '' && !isNaN(parseFloat(val))) ? parseFloat(val) : null,
          });
        });
      });

      const currentAssessmentHours = parseInt(totalHours, 10) || (assessmentMode === 'internal1' ? int1Hours : int2Hours) || 30;

      const attendancePayload = students.map(st => {
        const rawAttd = (attendanceData[st.id] !== undefined && attendanceData[st.id] !== '')
          ? parseInt(attendanceData[st.id], 10) || 0
          : (isPureLab ? (parseInt(labData[st.id]?.labAttendance, 10) || 0) : 0);

        const stLab = labData[st.id] || {};
        const rawLabAttd = (stLab.labAttendance !== undefined && stLab.labAttendance !== '' && !isNaN(parseInt(stLab.labAttendance, 10)))
          ? parseInt(stLab.labAttendance, 10)
          : null;

        const rawLabMark = (stLab.labMark !== undefined && stLab.labMark !== '' && !isNaN(parseFloat(stLab.labMark)))
          ? parseFloat(stLab.labMark)
          : null;

        const rawInternalExam = (internalExamData[st.id] !== undefined && internalExamData[st.id] !== '' && !isNaN(parseFloat(internalExamData[st.id])))
          ? parseFloat(internalExamData[st.id])
          : (internalExamData[st.id] === 'AB' ? 'AB' : null);

        const calculatedMark = resolveAttendanceMark(st.id, {
          attendanceMarks,
          attendanceData,
          totalHours: currentAssessmentHours,
          assessmentMode,
          int1AttendanceData,
          int1Hours,
          int2Hours,
          labHours,
          labData
        });

        return {
          studentId: st.id,
          hoursAttended: rawAttd,
          actualTakenHours: rawAttd,
          attendanceMark: calculatedMark,
          int1AttendanceHours: int1AttendanceData[st.id] !== undefined && int1AttendanceData[st.id] !== '' ? parseInt(int1AttendanceData[st.id], 10) || 0 : 0,
          internalExamMark: rawInternalExam !== null ? rawInternalExam : (isPureLab ? (rawLabMark !== null ? rawLabMark : '') : ''),
          labAttendance: rawLabAttd !== null ? rawLabAttd : (isPureLab ? rawAttd : null),
          labMark: rawLabMark !== null ? rawLabMark : null
        };
      });

      const payload = {
        regulation: '2025',
        subjectId: effectiveSubjectId,
        classId: effectiveClassId,
        staffId: user?.id,
        sessionLabel: assessmentMode,
        examDate: examDate || null,
        totalHours: parseInt(currentAssessmentHours, 10),
        int1Hours: parseInt(int1Hours || 0, 10),
        int2Hours: parseInt(int2Hours || 0, 10),
        labHours: parseInt(labHours || 0, 10),
        remedialAction: remedialAction,
        components: assessmentComponents.map((c) => ({
          typeId: c.typeId,
          label: c.label,
          conductedMax: parseFloat(c.conductedMax) || 100,
          maxMarks: parseFloat(c.max) || 0,
          icon: c.icon,
          color: c.color,
        })),
        marks: marksPayload,
        attendance: attendancePayload,
        actionType
      };

      const res = await marksAPI.submit(payload);

      if (res.sessionId) {
        setCurrentSession((prev) => ({ ...(prev || {}), id: res.sessionId, exam_date: examDate || null }));
        if (res.examDate !== undefined) {
          setExamDate(res.examDate ? String(res.examDate).substring(0, 10) : '');
        }
        try {
          const freshDetail = await marksAPI.getSessionDetail(res.sessionId);
          if (freshDetail) {
            if (freshDetail.session?.exam_date) {
              setExamDate(String(freshDetail.session.exam_date).substring(0, 10));
            }
            if (freshDetail.components) {
              const reloadedComps = (freshDetail.components || []).filter(Boolean).map((c) => ({
                uid: c.id,
                typeId: c.type_id,
                label: c.label,
                conductedMax: parseFloat(c.conducted_max) || 100,
                max: parseFloat(c.max_marks),
                icon: c.icon,
                color: c.color,
              }));
              setAssessmentComponents(reloadedComps);

              const reloadedMarks = {};
              (Array.isArray(freshDetail?.marks) ? freshDetail.marks : []).forEach(m => {
                if (m && m.student_id) {
                  if (!reloadedMarks[m.student_id]) reloadedMarks[m.student_id] = {};
                  reloadedMarks[m.student_id][m.component_id] = parseFloat(m.marks_obtained);
                }
              });
              setSessionBulk({
                marks: reloadedMarks,
                attendance: freshDetail.attendance || {},
                attendanceMarks: freshDetail.attendanceMarks || {},
                internalExam: freshDetail.internalExam || {},
                labData: freshDetail.labData || {},
                totalHours: freshDetail.session?.total_hours || 0
              });
            }
          }
        } catch (detailErr) {
          console.warn('Post-save refresh detail notice:', detailErr);
        }
      }

      markSaved();
      setSaved(true);
      setSessionStatus(actionType === 'frozen' ? 'locked' : 'draft');
      setIsComponentsDirty(false);
      setIsDateDirty(false);
      if (actionType === 'frozen') {
        alert('Marks have been frozen and locked successfully.');
      }
    } catch (err) {
      setSaveErr(err.message || 'Failed to save marks.');
      if (isAutoSave) throw err;
    } finally {
      if (!isAutoSave) setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('Are you sure you want to completely clear all marks for this subject? This will permanently delete any saved or fake marks in the database and give you a fresh, clean sheet.')) {
      return;
    }
    setSaving(true);
    try {
      await marksAPI.resetSession({
        classId: effectiveClassId,
        subjectId: effectiveSubjectId,
        sessionLabel: assessmentMode,
        sessionId: currentSession?.id,
        staffId: user?.id || currentSession?.staff_id || 'staff'
      });
      clearMarks();
      setCurrentSession(null);
      setAssessmentComponents([]);
      setExamDate('');
      setSessionStatus('draft');
      setSaved(false);
      setSaveErr('');
      setIsComponentsDirty(false);
      setIsDateDirty(false);
      const splits = selectedSubject ? getHourSplits(selectedSubject.ltpc, selectedSubject.type, selectedSubject.total_hours) : { int1: 30, int2: 30 };
      const prescribed = assessmentMode === 'internal2'
        ? (selectedSubject?.int2_hours ?? splits.int2 ?? 30)
        : (selectedSubject?.int1_hours ?? splits.int1 ?? 30);
      setTotalHours(prescribed);
      alert('Marks have been completely cleared and reset in the database.');
    } catch (err) {
      alert('Failed to reset marks: ' + (err.message || 'Server error'));
    } finally {
      setSaving(false);
    }
  };

  // Submit Unlock Request to HOD
  const handleRequestUnlock = async () => {
    if (!currentSession?.id) return;
    setSubmittingUnlock(true);
    try {
      await marksAPI.requestUnlock({
        sessionId: currentSession.id,
        subjectId: effectiveSubjectId,
        classId: effectiveClassId,
        staffId: user.id,
        reason: unlockReason
      });
      setSessionStatus('unlock_requested');
      setShowUnlockModal(false);
      setUnlockReason('');
    } catch (err) {
      alert(err.message || 'Failed to submit unlock request.');
    } finally {
      setSubmittingUnlock(false);
    }
  };

  // Instant unlock for HOD/Admin
  const handleUnlockSheet = async () => {
    if (!currentSession?.id) return;
    try {
      await marksAPI.unlockSession(currentSession.id);
      setSessionStatus('draft');
      setSaved(false);
    } catch (err) {
      alert(err.message || 'Failed to unlock sheet.');
    }
  };

  // All PDF/Excel generation opens full-screen preview first
  const handleDownloadPDF = async () => {
    if (!selectedClass || !selectedSubject) return;
    if (reportType === 'subject_analysis') {
      setDeclarationModalOpen(true);
      return;
    }
    setReportPreviewOpen(true);
  };

  const handleGenerateSubjectPDF = async (declarationData) => {
    setDeclarationModalOpen(false);
    setPreviewDeclarationData(declarationData);
    setReportPreviewOpen(true);
  };

  const executeSubjectPDF = async (options = {}) => {
    try {
      const activeSession = { ...(currentSession || {}), exam_date: examDate || currentSession?.exam_date };
      if (reportType === 'lab_marks_only') {
        const isCombined = ['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(selectedSubject?.type);
        const splits = getHourSplits(selectedSubject?.ltpc, selectedSubject?.type, selectedSubject?.total_hours || totalHours);
        const calcLab = isCombined
          ? parseInt(selectedSubject?.lab_hours || currentSession?.lab_hours || splits?.lab || 30, 10)
          : parseInt(labHours || totalHours || currentSession?.total_hours || selectedSubject?.total_hours || 60, 10);
        const { generateLaboratoryMarksOnlyPDF } = await import('../services/pdfReportGenerator');
        await generateLaboratoryMarksOnlyPDF({
          subject: selectedSubject,
          classObj: selectedClass,
          staff: { name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' },
          session: activeSession,
          students,
          attendanceData,
          labData,
          internalExamData,
          totalHours: isCombined ? calcLab : totalHours,
          labHours: calcLab,
          assessmentMode,
          targetPages: options?.targetPages || 'auto',
          user
        });
        return;
      }

      if (reportType === 'subject_analysis') {
        const { generateSubjectAnalysisPDF } = await import('../services/pdfReportGenerator');
        await generateSubjectAnalysisPDF({
          subject: selectedSubject,
          classObj: selectedClass,
          staff: { name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' },
          session: activeSession,
          remedialAction,
          students,
          allMarks: marksData,
          marksData,
          components: assessmentComponents,
          attendanceData,
          attendanceMarks,
          internalExamData,
          labData,
          assessmentMode,
          totalHours,
          int1Hours,
          int2Hours,
          labHours,
          int1AttendanceData,
          declarationData: previewDeclarationData || options?.declarationData || {},
          user
        });
        return;
      }

      const isTheoryCumLab = reportType === 'theory_cum_lab_marks' || ['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(selectedSubject?.type);
      const subjectToUse = isTheoryCumLab ? { ...selectedSubject, type: 'Theory-cum-Lab' } : { ...selectedSubject, type: 'Theory' };

      const withInternal = true;
      const { generateSubjectMarksListPDF } = await import('../services/pdfReportGenerator');
      await generateSubjectMarksListPDF({
        subject: subjectToUse,
        classObj: selectedClass,
        staff: { name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' },
        session: activeSession,
        students,
        marksData,
        attendanceData,
        attendanceMarks,
        internalExamData,
        labData,
        assessmentMode,
        components: assessmentComponents,
        totalHours,
        int1Hours,
        int2Hours,
        labHours,
        int1AttendanceData,
        withInternal,
        targetPages: options?.targetPages || 'auto',
        user
      });
    } catch (e) {
      alert('Failed to generate PDF: ' + e.message);
    }
  };

  const executeSubjectExcel = async (options = {}) => {
    try {
      const activeSession = { ...(currentSession || {}), exam_date: examDate || currentSession?.exam_date };
      if (reportType === 'lab_marks_only') {
        const isCombined = ['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(selectedSubject?.type);
        const splits = getHourSplits(selectedSubject?.ltpc, selectedSubject?.type, selectedSubject?.total_hours || totalHours);
        const calcLab = isCombined
          ? parseInt(selectedSubject?.lab_hours || currentSession?.lab_hours || splits?.lab || 30, 10)
          : parseInt(labHours || totalHours || currentSession?.total_hours || selectedSubject?.total_hours || 60, 10);
        await exportLaboratoryMarksExcel({
          subject: selectedSubject,
          classObj: selectedClass,
          staff: { name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' },
          session: activeSession,
          students,
          attendanceData,
          labData,
          internalExamData,
          totalHours: isCombined ? calcLab : totalHours,
          labHours: calcLab,
          assessmentMode,
          user
        });
        return;
      }

      if (reportType === 'subject_analysis') {
        await exportSubjectAnalysisExcel({
          subject: selectedSubject,
          classObj: selectedClass,
          staff: { name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' },
          session: activeSession,
          remedialAction,
          students,
          marksData,
          components: assessmentComponents,
          attendanceData,
          attendanceMarks,
          internalExamData,
          labData,
          assessmentMode,
          totalHours,
          int1Hours,
          int2Hours,
          labHours,
          int1AttendanceData,
          declarationData: previewDeclarationData || options?.declarationData || {},
          user
        });
        return;
      }

      const isTheoryCumLab = reportType === 'theory_cum_lab_marks' || ['Lab-cum-Theory', 'Theory-cum-Lab', 'Lab cum Theory', 'Theory cum Lab'].includes(selectedSubject?.type);
      const subjectToUse = isTheoryCumLab ? { ...selectedSubject, type: 'Theory-cum-Lab' } : { ...selectedSubject, type: 'Theory' };

      const withInternal = true;
      await exportSubjectMarksExcel({
        subject: subjectToUse,
        classObj: selectedClass,
        staff: { name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' },
        session: activeSession,
        students,
        marksData,
        attendanceData,
        attendanceMarks,
        internalExamData,
        labData,
        assessmentMode,
        components: assessmentComponents,
        totalHours,
        int1Hours,
        int2Hours,
        labHours,
        int1AttendanceData,
        withInternal,
        user
      });
    } catch (e) {
      alert('Failed to generate Excel: ' + e.message);
    }
  };

  const handleClassChange = (val) => {
    setClass(val);
    setSelectedComponentId(null);
    setStudentError('');
    if (!val) {
      sessionStorage.removeItem('last_classId_2025');
      sessionStorage.removeItem('last_subjectId_2025');
    } else {
      sessionStorage.setItem('last_classId_2025', String(val));
      sessionStorage.removeItem('last_subjectId_2025');
    }
    setAssessmentComponents([]);
    setCurrentSession(null);
    setSessionStatus('draft');
    setSaved(false);
    setSaveErr('');
    setIsDateDirty(false);
  };
  const handleSubjectChange = (val) => {
    setSubject(val);
    setSelectedComponentId(null);
    setStudentError('');
    if (val) {
      sessionStorage.setItem('last_subjectId_2025', String(val));
    } else {
      sessionStorage.removeItem('last_subjectId_2025');
    }
    setAssessmentComponents([]);
    setCurrentSession(null);
    setSessionStatus('draft');
    setSaved(false);
    setSaveErr('');
    setIsDateDirty(false);
  };

  const selectedClassObj = classes.find(c => c && String(c.id) === String(effectiveClassId));
  const userDept = (user?.department || '').trim().toLowerCase();
  const classDept = (selectedClassObj?.department || '').trim().toLowerCase();
  const className = (selectedClassObj?.name || '').trim().toLowerCase();

  const normDept = (d) => {
    if (!d) return '';
    const s = String(d).toLowerCase().trim();
    if (s.includes('artificial') || s.includes('data') || s.includes('aids') || s.includes('ai&ds') || s === 'ad') return 'aids';
    if (s.includes('information') || s === 'it') return 'it';
    if (s.includes('computer') || s === 'cse') return 'cse';
    if (s.includes('mech')) return 'mech';
    if (s.includes('civil')) return 'civil';
    if (s.includes('electrical') || s === 'eee') return 'eee';
    if (s.includes('electronic') || s === 'ece') return 'ece';
    if (s.includes('science') || s.includes('humanities') || s === 's&h') return 'sh';
    return s;
  };

  const inferDeptFromCode = (code) => {
    if (!code) return '';
    const c = String(code).trim().toUpperCase();
    // 1. Longest / specific prefixes first (3 characters)
    if (/^(CBM|CEC)/.test(c)) return 'ece';
    if (/^CCS/.test(c)) return 'cse';
    if (/^(CME|CRA|OME|OML)/.test(c)) return 'mech';
    if (/^OGI/.test(c)) return 'civil';
    if (/^OHS/.test(c)) return 'sh';
    // 2. Standard 2-character prefixes
    if (/^(MA|PH|CY|GE|HS|BS|UC|EN)/.test(c)) return 'sh';
    if (/^(CS|CB|CP)/.test(c)) return 'cse';
    if (/^(IT|CW)/.test(c)) return 'it';
    if (/^AD/.test(c)) return 'aids';
    if (/^EC/.test(c)) return 'ece';
    if (/^EE/.test(c)) return 'eee';
    if (/^ME/.test(c)) return 'mech';
    if (/^(CE|AG|GI)/.test(c)) return 'civil';
    return '';
  };

  const resolveClassOwningDept = (cls) => {
    if (!cls) return '';
    const clsId = String(cls.id || '').trim();
    const clsName = String(cls.name || '').trim().toUpperCase();
    const clsDept = String(cls.department || '').trim();

    if (
      clsId === 'CL_1794306342' || clsId === 'CL_1795140566' ||
      /^ME[_\-/]CSE/i.test(clsId) ||
      (clsName.includes('CSE') && (clsName.includes('ME') || clsName.includes('M.E.')))
    ) {
      return 'cse';
    }
    if (
      clsId === 'CL_1794909437' ||
      /^ME[_\-/]EST/i.test(clsId) ||
      clsName.includes('EST') || clsName.includes('EMBEDDED')
    ) {
      return 'ece';
    }
    if (
      clsId === 'CL_1794909933' || clsId === 'CL_1794909988' ||
      /^ME[_\-/]SE/i.test(clsId) ||
      (/\bSE\b/.test(clsName) && (clsName.includes('ME') || clsName.includes('M.E.'))) ||
      clsName.includes('STRUCTURAL')
    ) {
      return 'civil';
    }
    if (
      clsId === 'CL_1794910479' || clsId === 'CL_1794910622' ||
      /^ME[_\-/]MFE/i.test(clsId) ||
      clsName.includes('MFE') || clsName.includes('MANUFACTURING')
    ) {
      return 'mech';
    }
    return normDept(clsDept);
  };

  const userDeptNorm = normDept(user?.department);
  const classDeptNorm = resolveClassOwningDept(selectedClass);
  const subDeptNorm = normDept(selectedSubject?.department) || classDeptNorm || inferDeptFromCode(selectedSubject?.code);
  const isClassAuthorized = Boolean(userDeptNorm && classDeptNorm && userDeptNorm === classDeptNorm);
  const isSubjectDeptHod = user?.role === 'hod' && (Boolean(userDeptNorm && subDeptNorm && userDeptNorm === subDeptNorm) || isClassAuthorized);

  // Server-authoritative fail-closed direct unlock authorization:
  // Direct unlock strictly requires currentSession?.can_unlock === true from GET /sessions/:id.
  // Missing, undefined, null, or false values strictly deny direct unlock.
  const canDirectlyUnlock = Boolean(
    user?.role === 'admin' ||
    user?.role === 'principal' ||
    user?.role === 'vice_principal' ||
    currentSession?.can_unlock === true
  );
  const step = !selectedSubject ? 1 : (assessmentComponents.length > 0 ? 3 : 2);
  const isPrincipal = user?.role === 'principal' || user?.role === 'vice_principal';
  const isLocked = isPrincipal || ((sessionStatus === 'locked' || sessionStatus === 'unlock_requested') && !canDirectlyUnlock);
  const canEnterMarks = isPrincipal || assessmentComponents.length > 0 || (isPureLab && (!assessmentComponents || assessmentComponents.length === 0));

  if (loading) {
    return (
      <div className={styles.loadingState}>
        <Loader size={28} className={styles.spinner} />
        <p>Loading class & session data from database…</p>
      </div>
    );
  }

  return (
    <div>
      <div className={styles.steps}>
        {[
          { n: 1, label: 'Select Class & Subject' },
          { n: 2, label: 'Build Assessment Sheet' },
          { n: 3, label: 'Enter & Submit Marks' },
        ].map((s) => (
          <div
            key={s.n}
            className={`${styles.step} ${step === s.n ? styles.stepActive : ''} ${step > s.n ? styles.stepDone : ''}`}
          >
            <div className={styles.stepNum}>{step > s.n ? <CheckCircle size={14} /> : s.n}</div>
            <span className={styles.stepLabel}>{s.label}</span>
            {s.n < 3 && <div className={styles.stepLine} />}
          </div>
        ))}
      </div>

      <ClassSubjectSelector
        classes={classes}
        subjects={subjects}
        selectedClass={effectiveClassId}
        selectedSubject={effectiveSubjectId}
        onClassChange={handleClassChange}
        onSubjectChange={handleSubjectChange}
      />

      {selectedSubject && (
        <>
          {/* Lock / Unlock Banner (Hidden for Principal/VP) */}
          {sessionStatus === 'locked' && !isPrincipal && (
            <div className={styles.lockBanner}>
              <div className={styles.lockBannerLeft}>
                <Lock size={18} />
                <span>This Marks Sheet is <strong>Locked</strong> after submission. {canDirectlyUnlock ? 'You can unlock it.' : 'Changes require Subject HOD approval.'}</span>
              </div>
              {canDirectlyUnlock ? (
                <button className={styles.requestUnlockBtn} onClick={handleUnlockSheet}>
                  <Key size={14} /> Unlock Sheet
                </button>
              ) : (
                <button className={styles.requestUnlockBtn} onClick={() => setShowUnlockModal(true)}>
                  <Key size={14} /> Request Edit Permission
                </button>
              )}
            </div>
          )}

          {sessionStatus === 'unlock_requested' && !isPrincipal && (
            <div className={styles.lockBanner}>
              <div className={styles.lockBannerLeft}>
                <Clock size={18} />
                <span>Unlock Request Pending: Waiting for <strong>HOD Approval</strong> to edit marks.</span>
              </div>
              <span className={styles.pendingBadge}>Approval Pending</span>
            </div>
          )}

          {/* Enhanced Subject & Faculty Banner */}
          <div className={styles.subjectStrip}>
            <div className={styles.subjectInfoLeft}>
              <div className={styles.badgeRow}>
                <span className={styles.codeBadge}>{selectedSubject?.code}</span>
                <span className={styles.typeBadge}>{selectedSubject?.type || 'Theory'}</span>
                <span className={styles.regBadge}>{isPG ? 'PG Regulation 2025' : 'Regulation 2025'}</span>
                {selectedSubject?.ltpc && (
                  <span className={styles.ltpcBadge}>LTPC: {selectedSubject.ltpc}</span>
                )}
                {/* Auto-display Total Hours assigned via LTPC at top */}
                <span className={styles.totalHoursBadge} style={{
                  background: '#eff6ff',
                  color: '#1d4ed8',
                  border: '1px solid #bfdbfe',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}>
                  ⏱ Total Hours: <strong>{assessmentMode === 'internal1' ? int1Hours : int2Hours} hrs</strong>
                  {selectedSubject?.type?.includes('Lab') && labHours > 0 ? ` + ${labHours} Lab hrs` : ''}
                  <span style={{ opacity: 0.75, fontWeight: 500 }}>
                    ({selectedSubject?.total_hours || (int1Hours + int2Hours + labHours)} Course Hrs)
                  </span>
                </span>
                {isPrincipal ? (
                  <span className={styles.roleBadgePrincipal}>
                    🏛 Principal Review Panel
                  </span>
                ) : user?.role === 'hod' ? (
                  <span className={styles.roleBadgeHod}>
                    🏢 HOD Monitoring Panel • {user?.department || selectedClass?.department || 'Dept'}
                  </span>
                ) : user?.isClassCoordinator ? (
                  <span className={styles.roleBadgeCoord}>
                    📋 Class In-Charge View
                  </span>
                ) : (
                  <span className={styles.roleBadgeStaff}>
                    📝 Faculty Marks Entry Portal
                  </span>
                )}
              </div>

              <h2 className={styles.subjectTitle}>{selectedSubject?.name}</h2>
              <p className={styles.classDeptInfo}>
                🎓 Class: {selectedClass?.name || 'Class'} · {selectedClass?.department || selectedSubject?.department || 'Engineering'}
              </p>

              {/* Prominent Faculty In-Charge Indicator */}
              <div className={styles.staffInChargeBox}>
                <div className={styles.staffIconCircle}>
                  <UserCheck size={18} />
                </div>
                <div className={styles.staffTextGroup}>
                  <span className={styles.staffLabel}>FACULTY / STAFF IN-CHARGE</span>
                  <div className={styles.staffNameHighlight}>
                    <span>{handlingFacultyName}</span>
                    {handlingFacultyDesig && (
                      <span className={styles.staffDesig}>({handlingFacultyDesig})</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.subjectStripRight}>
              <div className={styles.assessmentSelector}>
                <label>Assessment Mode:</label>
                <select
                  value={assessmentMode}
                  onChange={(e) => setAssessmentMode(e.target.value)}
                  className={styles.dropdown}
                >
                  <option value="internal1">Internal Assessment 1</option>
                  <option value="internal2">Internal Assessment 2</option>
                </select>
              </div>

              <div className={styles.examDateSelector}>
                <label>Exam Date:</label>
                <input
                  type="date"
                  value={examDate}
                  onChange={(e) => {
                    setExamDate(e.target.value);
                    setSaved(false);
                    setIsDateDirty(true);
                  }}
                  disabled={isLocked}
                  className={styles.examDateInput}
                  title={isLocked ? "Exam date is locked after submission" : "Select Subject Assessment Exam Date"}
                />
              </div>

              {sessionStatus === 'locked' ? (
                <div className={`${styles.sessionStateBadge} ${styles.stateLocked}`}>
                  <Lock size={12} /> Status: Marks Frozen &amp; Locked
                </div>
              ) : sessionStatus === 'unlock_requested' ? (
                <div className={`${styles.sessionStateBadge} ${styles.statePending}`}>
                  <Clock size={12} /> Status: Unlock Approval Pending
                </div>
              ) : (
                <div className={`${styles.sessionStateBadge} ${styles.stateDraft}`}>
                  <Clock size={12} /> Status: Draft (Editable)
                </div>
              )}
            </div>
          </div>
          {!isPrincipal && (
            <ComponentBuilder
              components={assessmentComponents}
              onChange={(comps) => { setAssessmentComponents(comps); setSaved(false); setIsComponentsDirty(true); }}
              isLocked={isLocked}
              maxAllocation={dynamicCiaMax}
              isPG={isPG}
              subjectType={selectedSubject?.type || 'Theory'}
              selectedComponentId={selectedComponentId}
              onSelectComponent={setSelectedComponentId}
            />
          )}

          {isPureLab && assessmentComponents.length === 0 && (
            <div style={{
              background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)',
              border: '1.5px solid #86efac',
              borderRadius: '10px',
              padding: '14px 18px',
              margin: '16px 0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 2px 4px rgba(22, 101, 52, 0.05)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#166534', fontWeight: 600 }}>
                <span style={{ fontSize: '1.3rem' }}>🔬</span>
                <span>Laboratory / Practical Course — Click "Load Practical Preset" above for standard 95M assessment components + 5M Attendance, or enter direct lab marks below.</span>
              </div>
              <span style={{ fontSize: '0.8rem', background: '#16a34a', color: '#fff', padding: '4px 10px', borderRadius: '6px', fontWeight: 600 }}>
                Standard 95M + 5M
              </span>
            </div>
          )}
        </>
      )}

      {/* Student Loading State */}
      {canEnterMarks && studentsLoading && (
        <div style={{
          background: 'var(--surface, #ffffff)',
          border: '1px solid var(--border-solid, #e2e8f0)',
          borderRadius: '12px',
          padding: '36px 24px',
          textAlign: 'center',
          margin: '24px 0',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
        }}>
          <div style={{ color: 'var(--text-secondary, #64748b)', fontSize: '0.95rem' }}>
            Loading enrolled students...
          </div>
        </div>
      )}

      {/* Access Restriction / Error State (e.g. 403 Forbidden) */}
      {canEnterMarks && !studentsLoading && studentError && (
        <div style={{
          background: 'var(--surface, #ffffff)',
          border: '1px solid #fecaca',
          borderRadius: '12px',
          padding: '36px 24px',
          textAlign: 'center',
          margin: '24px 0',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
        }}>
          <AlertCircle size={38} style={{ color: '#ef4444', marginBottom: '12px' }} />
          <h3 style={{ margin: '0 0 8px', color: '#b91c1c' }}>Access Restricted</h3>
          <p style={{ margin: 0, color: '#7f1d1d', fontSize: '0.9rem' }}>
            {studentError}
          </p>
        </div>
      )}

      {/* Genuine Empty Roster State (HTTP 200 with 0 students) */}
      {canEnterMarks && !studentsLoading && !studentError && (!students || students.length === 0) && (
        <div style={{
          background: 'var(--surface, #ffffff)',
          border: '1px solid var(--border-solid, #e2e8f0)',
          borderRadius: '12px',
          padding: '36px 24px',
          textAlign: 'center',
          margin: '24px 0',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
        }}>
          <UserCheck size={38} style={{ color: '#94a3b8', marginBottom: '12px' }} />
          <h3 style={{ margin: '0 0 8px', color: 'var(--text-primary, #1e293b)' }}>No Students Enrolled</h3>
          <p style={{ margin: 0, color: 'var(--text-secondary, #64748b)', fontSize: '0.9rem' }}>
            There are currently no students registered or assigned to this class ({classes.find(c => String(c.id) === String(effectiveClassId))?.name || 'Selected Class'}).
            Please enroll students or assign them to this class in the Admin Portal to enter marks.
          </p>
        </div>
      )}

      {canEnterMarks && !studentsLoading && !studentError && students.length > 0 && (
        <>
          <MarksTable
            students={students}
            components={assessmentComponents}
            selectedComponentId={selectedComponentId}
            onSelectComponent={setSelectedComponentId}
            marksData={marksData}
            attendanceData={attendanceData}
            attendanceMarks={attendanceMarks}
            int1AttendanceData={int1AttendanceData}
            internalExamData={internalExamData}
            labData={labData}
            totalHours={totalHours}
            int1Hours={int1Hours}
            int2Hours={int2Hours}
            labHours={labHours}
            assessmentMode={assessmentMode}
            selectedSubject={selectedSubject}
            onMarkChange={setMark}
            onAttendanceChange={setAttendance}
            onInternalExamChange={setInternalExam}
            onLabDataChange={setLabData}
            onTotalHoursChange={(val) => { setTotalHours(val); setSaved(false); }}
            isLocked={isLocked}
            isPG={isPG}
          />

          {!isPrincipal && (
            <div style={{ marginTop: '24px', background: 'var(--surface)', padding: '20px', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
              <h4 style={{ margin: '0 0 10px', fontSize: '1rem', color: 'var(--text-primary)' }}>Manual Remarks & Improvement Plan (NAC/TLP-07a.21)</h4>
              <p style={{ margin: '0 0 12px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Provide qualitative inputs, remarks, or a remedial action plan for this assessment. This will be included in the Subject Analysis Report.
              </p>
              <textarea
                value={remedialAction}
                onChange={(e) => { setRemedialAction(e.target.value); setSaved(false); setIsComponentsDirty(true); }}
                placeholder="e.g. Extra coaching classes arranged for slow learners..."
                disabled={isLocked}
                style={{
                  width: '100%', minHeight: '80px', padding: '12px', borderRadius: '8px',
                  border: '1px solid var(--border-solid)', background: isLocked ? 'var(--bg)' : '#fff',
                  fontSize: '0.9rem', resize: 'vertical'
                }}
              />
            </div>
          )}
        </>
      )}

      {/* Action Bar (always visible if a subject is selected) */}
      {selectedSubject && (
        <div className={styles.actionBar}>
          <div className={styles.actionLeft}>
            {saved && !isPrincipal && (
              <div className={styles.savedMsg}>
                <CheckCircle size={16} />
                Marks saved to database!
              </div>
            )}
            {saveErr && !isPrincipal && (
              <div className={styles.errorMsg}>
                <AlertTriangle size={16} />
                {saveErr}
              </div>
            )}
            {(isDirty || isComponentsDirty || isDateDirty) && !saved && !saveErr && !isPrincipal && (
              <div className={styles.dirtyMsg}>
                <AlertTriangle size={16} />
                Unsaved changes. Click "Save Draft" to save.
              </div>
            )}
          </div>
          <div className={styles.actionRight}>
            <div className={styles.downloadGroup}>
              <select
                className={styles.downloadSelect}
                value={reportType}
                onChange={(e) => {
                  const val = e.target.value;
                  setReportType(val);
                  if (val === 'subject_analysis') {
                    setDeclarationModalOpen(true);
                  }
                }}
              >
                <option value="theory_marks">Theory Mark Statement (NAC/TLP-07a.20)</option>
                <option value="theory_cum_lab_marks">Theory-cum-Lab Mark Statement</option>
                <option value="lab_marks_only">Lab Mark Statement</option>
                <option value="subject_analysis">Subject Analysis Report (NAC/TLP-07a.21)</option>
              </select>
              <button className={styles.downloadBtn} onClick={handleDownloadPDF}>
                <Download size={15} /> Download PDF Statement
              </button>
            </div>
            {!isPrincipal && (
              <>
                <button className={styles.clearBtn} onClick={handleReset} id="clear-marks-btn" disabled={isLocked && user?.role !== 'hod' && user?.role !== 'admin'}>
                  <RotateCcw size={15} /> Clear Marks
                </button>
                <button
                  className={styles.saveBtn}
                  onClick={() => handleSave('draft')}
                  disabled={saving || (!isDirty && !isComponentsDirty && !isDateDirty) || isLocked}
                  id="save-marks-btn"
                  style={{ background: 'var(--surface)', color: 'var(--primary)', border: '1px solid var(--primary)' }}
                >
                  {saving
                    ? <><Loader size={15} className={styles.spinner} /> Saving…</>
                    : <><Save size={15} /> Save Draft</>
                  }
                </button>
                <button
                  className={styles.saveBtn}
                  onClick={() => {
                    if (window.confirm('Are you sure you want to freeze these marks? You will not be able to edit them further without HOD approval.')) {
                      handleSave('frozen');
                    }
                  }}
                  disabled={saving || isLocked}
                  id="freeze-marks-btn"
                  style={{ background: 'var(--danger)', color: '#fff', border: 'none' }}
                >
                  {saving
                    ? <><Loader size={15} className={styles.spinner} /> Freezing…</>
                    : <><Lock size={15} /> Freeze Marks</>
                  }
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {selectedSubject && !isPureLab && assessmentComponents.length === 0 && !isPrincipal && (
        <div className={styles.promptBox}>
          <p>👆 Add at least one assessment component above to start entering marks.</p>
        </div>
      )}

      {/* Unlock Request Modal */}
      {showUnlockModal && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard}>
            <h3><Key size={18} /> Request Edit Permission from HOD</h3>
            <p>Please enter the reason why you need to modify the locked marks for <strong>{selectedSubject?.name}</strong>:</p>
            <textarea
              className={styles.modalTextarea}
              placeholder="e.g. Correction needed in Assignment 2 marks for Reg.No 921025205001..."
              value={unlockReason}
              onChange={(e) => setUnlockReason(e.target.value)}
            />
            <div className={styles.modalActions}>
              <button className={styles.modalCancelBtn} onClick={() => setShowUnlockModal(false)}>Cancel</button>
              <button className={styles.modalSubmitBtn} onClick={handleRequestUnlock} disabled={submittingUnlock || !unlockReason.trim()}>
                {submittingUnlock ? 'Submitting…' : 'Submit Request to Subject HOD'}
              </button>
            </div>
          </div>
        </div>
      )}

      <DeclarationModal
        isOpen={declarationModalOpen}
        onClose={() => setDeclarationModalOpen(false)}
        onSubmit={handleGenerateSubjectPDF}
        session={currentSession}
      />

      <ReportPreviewModal
        isOpen={reportPreviewOpen}
        onClose={() => setReportPreviewOpen(false)}
        onDownloadPDF={(options) => {
          executeSubjectPDF(options);
          setReportPreviewOpen(false);
        }}
        onDownloadExcel={(options) => {
          executeSubjectExcel(options);
          setReportPreviewOpen(false);
        }}
        title={reportType === 'lab_marks_only'
          ? `Lab Mark Statement — ${selectedSubject?.code || ''} ${selectedSubject?.name || ''}`
          : reportType === 'subject_analysis'
            ? `Subject Analysis Report (NAC/TLP-07a.21) — ${selectedSubject?.code || ''} ${selectedSubject?.name || ''}`
            : reportType === 'theory_cum_lab_marks'
              ? `Theory-cum-Lab Mark Statement — ${selectedSubject?.code || ''} ${selectedSubject?.name || ''}`
              : `Theory Mark Statement (NAC/TLP-07a.20) — ${selectedSubject?.code || ''} ${selectedSubject?.name || ''}`}
        subject={reportType === 'theory_cum_lab_marks'
          ? { ...selectedSubject, type: 'Theory-cum-Lab' }
          : reportType === 'theory_marks'
            ? { ...selectedSubject, type: 'Theory' }
            : selectedSubject}
        classObj={selectedClass}
        staff={{ name: currentSession?.staff_name || selectedSubject?.faculty_name || selectedSubject?.staff_name || user?.name || 'Faculty Staff' }}
        assessmentMode={assessmentMode}
        withInternal={true}
        students={students}
        marksData={marksData}
        attendanceData={attendanceData}
        attendanceMarks={attendanceMarks}
        internalExamData={internalExamData}
        labData={labData}
        components={assessmentComponents}
        totalHours={totalHours}
        int1Hours={int1Hours}
        int2Hours={int2Hours}
        labHours={labHours}
        int1AttendanceData={int1AttendanceData}
        regulation="2025"
        reportType={reportType === 'lab_marks_only' ? 'lab_marks_only' : reportType === 'subject_analysis' ? 'subject_analysis' : 'subject_marks'}
        isLabOnly={reportType === 'lab_marks_only'}
        declarationData={previewDeclarationData || {}}
      />
    </div>
  );
}
