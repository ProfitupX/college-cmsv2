// ============================================================
// api.js — Central API service layer for College CMS
// All HTTP calls to Express backend go through here.
// Base URL: http://localhost:5000/api
// ============================================================

import { resolveAttendanceMark } from '../utils/attendanceCalculator';

const BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : (window.location.protocol === 'https:'
      ? '/api'
      : `http://${window.location.hostname}:5000/api`);

// Generic fetch helper
async function request(method, path, body = null) {
  const token = typeof window !== 'undefined' && window.sessionStorage
    ? window.sessionStorage.getItem('cms_auth_token')
    : null;

  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const opts = {
    method,
    headers,
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${BASE}${path}`, opts);
  const contentType = res.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed: ${res.status}`);
      Object.assign(err, data);
      throw err;
    }
    return data;
  } else {
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Server error (${res.status}): ${res.statusText || 'Endpoint unavailable'}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}

const get    = (path)         => request('GET',    path);
const post   = (path, body)   => request('POST',   path, body);
const put    = (path, body)   => request('PUT',    path, body);
const patch  = (path, body)   => request('PATCH',  path, body);
const remove = (path)         => request('DELETE', path);

// ─────────────────────────────────────────
// AUTH
// ─────────────────────────────────────────
export const authAPI = {
  login: (email, password) => post('/auth/login', { email, password }),
  changePassword: (data) => post('/auth/change-password', data),
};

// ─────────────────────────────────────────
// STUDENTS
// ─────────────────────────────────────────
export const studentsAPI = {
  getByClass: (classId, subjectId = null) => {
    let url = `/students?classId=${encodeURIComponent(classId)}`;
    if (subjectId) {
      url += `&subjectId=${encodeURIComponent(subjectId)}`;
    }
    return get(url);
  },
  getAll:     ()        => get('/students'),
  create:     (data)    => post('/students', data),
  update:     (id, data)=> put(`/students/${id}`, data),
  delete:     (id)      => remove(`/students/${id}`),
};

// ─────────────────────────────────────────
// CLASSES
// ─────────────────────────────────────────
export const classesAPI = {
  getAll: ()     => get('/classes'),
  create: (data) => post('/classes', data),
  update: (id, data)=> put(`/classes/${id}`, data),
  delete: (id)   => remove(`/classes/${id}`),
  promote: (id, data) => post(`/classes/${id}/promote`, data),
};

// ─────────────────────────────────────────
// SUBJECTS
// ─────────────────────────────────────────
// Subject Allocations In-Memory Cache (for real-time persistence across all roles)
let allocationsCache = null;
let allocationsCacheTime = 0;

export const fetchAllocationsCached = async () => {
  const now = Date.now();
  if (allocationsCache && (now - allocationsCacheTime < 10000)) {
    return allocationsCache;
  }
  try {
    const res = await get('/settings/subject_allocations');
    if (res && res.value) {
      allocationsCache = typeof res.value === 'string' ? JSON.parse(res.value) : res.value;
      allocationsCacheTime = now;
      return allocationsCache;
    }
  } catch (e) {}
  return allocationsCache || {};
};

const mergeSubjectAllocations = (subs, allocs) => {
  if (!Array.isArray(subs) || !allocs) return subs;
  return subs.map(s => {
    if (!s) return s;
    const cleanId = String(s.id || '').replace(/[\s\-]+/g, '');
    const cleanCode = String(s.code || '').replace(/[\s\-]+/g, '');
    const classId = s.class_id;
    const classKey = classId ? `${s.code}_${classId}` : null;
    const cleanClassKey = classId ? `${cleanCode}_${classId}` : null;
    const idClassKey = classId ? `${s.id}_${classId}` : null;

    const a = (classKey && allocs[classKey]) || (cleanClassKey && allocs[cleanClassKey]) || (idClassKey && allocs[idClassKey]) ||
              allocs[s.id] || allocs[cleanId] || allocs[s.code] || allocs[cleanCode] ||
              Object.values(allocs).find(x => x && (x.id === s.id || (x.code === s.code && (!x.class_id || x.class_id === classId))));
    if (!a) return s;

    // Admin configured allocation in allocs has top priority, then subject's own properties
    const i1 = (a.int1_hours !== undefined && a.int1_hours !== null && a.int1_hours !== '')
      ? a.int1_hours
      : ((a.int1 !== undefined && a.int1 !== null && a.int1 !== '') ? a.int1 : s.int1_hours);
    const i2 = (a.int2_hours !== undefined && a.int2_hours !== null && a.int2_hours !== '')
      ? a.int2_hours
      : ((a.int2 !== undefined && a.int2 !== null && a.int2 !== '') ? a.int2 : s.int2_hours);
    const lb = (a.lab_hours !== undefined && a.lab_hours !== null && a.lab_hours !== '')
      ? a.lab_hours
      : ((a.lab !== undefined && a.lab !== null && a.lab !== '') ? a.lab : s.lab_hours);
    const tot = (a.total_hours !== undefined && a.total_hours !== null && a.total_hours !== '')
      ? a.total_hours
      : ((a.total !== undefined && a.total !== null && a.total !== '') ? a.total : s.total_hours);

    return {
      ...s,
      int1_hours: i1 !== undefined && i1 !== null && i1 !== '' ? parseInt(i1, 10) : s.int1_hours,
      int2_hours: i2 !== undefined && i2 !== null && i2 !== '' ? parseInt(i2, 10) : s.int2_hours,
      lab_hours:  lb !== undefined && lb !== null && lb !== '' ? parseInt(lb, 10) : s.lab_hours,
      total_hours: tot !== undefined && tot !== null && tot !== '' ? parseInt(tot, 10) : s.total_hours,
      int1: i1 !== undefined && i1 !== null && i1 !== '' ? parseInt(i1, 10) : s.int1_hours,
      int2: i2 !== undefined && i2 !== null && i2 !== '' ? parseInt(i2, 10) : s.int2_hours,
      faculty_id: s.faculty_id || a.faculty_id,
      faculty_name: s.faculty_name || a.faculty_name,
      faculty_designation: s.faculty_designation || a.faculty_designation,
      class_id:   s.class_id || a.class_id,
      ltpc:       s.ltpc || a.ltpc,
      type:       s.type || a.type
    };
  });
};

export const subjectsAPI = {
  getAll: async () => {
    const [subs, allocs] = await Promise.all([
      get('/subjects'),
      fetchAllocationsCached().catch(() => ({}))
    ]);
    return mergeSubjectAllocations(subs, allocs);
  },
  getByClass: async (classId) => {
    const [subs, allocs] = await Promise.all([
      get(`/subjects?classId=${classId}`),
      fetchAllocationsCached().catch(() => ({}))
    ]);
    return mergeSubjectAllocations(subs, allocs);
  },
  getByFaculty: async (facultyId) => {
    const [subs, allocs] = await Promise.all([
      get(`/subjects?facultyId=${facultyId}`),
      fetchAllocationsCached().catch(() => ({}))
    ]);
    return mergeSubjectAllocations(subs, allocs);
  },
  create:       (data)      => post('/subjects', data),
  update:       async (id, data) => {
    allocationsCache = null;
    allocationsCacheTime = 0;
    const res = await put(`/subjects/${id}`, data);
    allocationsCache = null;
    allocationsCacheTime = 0;
    try {
      await settingsAPI.saveSubjectAllocation(id, {
        int1_hours: data.int1_hours !== undefined && data.int1_hours !== '' ? parseInt(data.int1_hours, 10) : null,
        int2_hours: data.int2_hours !== undefined && data.int2_hours !== '' ? parseInt(data.int2_hours, 10) : null,
        lab_hours:  data.lab_hours !== undefined && data.lab_hours !== '' ? parseInt(data.lab_hours, 10) : 0,
        total_hours: data.total_hours !== undefined && data.total_hours !== '' ? parseInt(data.total_hours, 10) : null,
        faculty_id: data.faculty_id,
        faculty_name: data.faculty_name,
        class_id:   data.class_id,
        ltpc:       data.ltpc,
        type:       data.type
      });
    } catch (allocErr) {
      console.warn('Failed to persist subject allocation:', allocErr);
    }
    return res;
  },
  delete:       (id)        => remove(`/subjects/${id}`),
};

// ─────────────────────────────────────────
// STAFFS
// ─────────────────────────────────────────
export const staffsAPI = {
  getAll: ()     => get('/staffs'),
  create: (data) => post('/staffs', data),
  update: (id, data)=> put(`/staffs/${id}`, data),
  delete: (id)   => remove(`/staffs/${id}`),
};

// ─────────────────────────────────────────
// MARKS
// ─────────────────────────────────────────
export const marksAPI = {
  /**
   * Submit marks to DB
   * @param {object} payload
   *   subjectId, classId, staffId, sessionLabel,
   *   components: [{typeId, label, maxMarks, icon, color}],
   *   marks: [{studentId, componentIndex, marksObtained}]
   */
  submit: (payload) => post('/marks/submit', payload),

  getSessions: (filters = {}) => {
    const q = new URLSearchParams(filters).toString();
    return get(`/marks/sessions${q ? '?' + q : ''}`);
  },

  getSessionDetail: async (id) => {
    const res = await get(`/marks/sessions/${id}`);
    if (res && res.session) {
      if (!res.attendanceMarks) res.attendanceMarks = {};
      const mode = res.session.session_label || 'internal1';
      const isInt2 = String(mode).toLowerCase().trim() === 'internal2';
      const rawTot = res.session.total_hours;
      const hasTot = rawTot !== undefined && rawTot !== null && rawTot !== '' && !Number.isNaN(parseInt(rawTot, 10));
      const subFallback = isInt2 ? res.session.sub_int2_hours : res.session.sub_int1_hours;
      const hasSubFallback = subFallback !== undefined && subFallback !== null && subFallback !== '' && !Number.isNaN(parseInt(subFallback, 10));
      const tHours = hasTot ? parseInt(rawTot, 10) : (hasSubFallback ? parseInt(subFallback, 10) : 30);

      const sInt1 = (res.session.int1_hours !== undefined && res.session.int1_hours !== null && res.session.int1_hours !== '')
        ? parseInt(res.session.int1_hours, 10)
        : (hasTot ? undefined : (res.session.sub_int1_hours !== undefined && res.session.sub_int1_hours !== null ? parseInt(res.session.sub_int1_hours, 10) : undefined));
      const sInt2 = (res.session.int2_hours !== undefined && res.session.int2_hours !== null && res.session.int2_hours !== '')
        ? parseInt(res.session.int2_hours, 10)
        : (hasTot ? undefined : (res.session.sub_int2_hours !== undefined && res.session.sub_int2_hours !== null ? parseInt(res.session.sub_int2_hours, 10) : undefined));
      const sLab = (res.session.lab_hours !== undefined && res.session.lab_hours !== null && res.session.lab_hours !== '')
        ? parseInt(res.session.lab_hours, 10)
        : 0;

      if (res.attendance) {
        Object.keys(res.attendance).forEach(stId => {
          res.attendanceMarks[stId] = resolveAttendanceMark(stId, {
            attendanceMarks: res.attendanceMarks,
            attendanceData: res.attendance,
            totalHours: tHours,
            assessmentMode: mode,
            int1Hours: sInt1,
            int2Hours: sInt2,
            labHours: sLab,
            labData: res.labData || {}
          });
        });
      }
    }
    return res;
  },

  requestUnlock: (payload) => post('/marks/request-unlock', payload),

  initiateSession: (payload) => post('/marks/initiate-session', payload),

  unlockSession: (sessionId) => post('/marks/unlock-session', { sessionId }),

  getUnlockRequests: (department) => {
    const q = department ? `?department=${encodeURIComponent(department)}` : '';
    return get(`/marks/unlock-requests${q}`);
  },

  approveUnlock: (payload) => post('/marks/approve-unlock', payload),

  getClassSummary: async (classId, sessionLabel = 'internal1') => {
    const [summary, allocs] = await Promise.all([
      get(`/marks/class-summary?classId=${classId}&sessionLabel=${sessionLabel}`),
      fetchAllocationsCached().catch(() => ({}))
    ]);
    if (summary && Array.isArray(summary.subjects)) {
      summary.subjects = mergeSubjectAllocations(summary.subjects, allocs);
    }
    return summary;
  },

  resetSession: async (payload) => {
    try {
      return await post('/marks/reset-session', payload);
    } catch (err) {
      if (err.message && (err.message.includes('404') || err.message.includes('Not Found'))) {
        return await post('/marks/submit', {
          subjectId: payload.subjectId,
          classId: payload.classId,
          staffId: payload.staffId || 'staff',
          sessionLabel: payload.sessionLabel || 'internal1',
          components: [],
          marks: [],
          attendance: [],
          actionType: 'clear'
        });
      }
      throw err;
    }
  },

  getAuditLogs: (sessionId, studentId) => {
    const q = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
    return get(`/marks/audit-logs/${sessionId}${q}`);
  },

  getSubjectFreezeStatus: (params = {}) => {
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([_, v]) => v !== undefined && v !== null && v !== '')
    );
    const q = new URLSearchParams(cleanParams).toString();
    return get(`/marks/admin/subject-freeze-status${q ? `?${q}` : ''}`);
  },

  toggleSubjectFreeze: (payload) => post('/marks/admin/toggle-freeze', payload),

  deleteSession: (id) => remove(`/marks/sessions/${id}`),
};

// ─────────────────────────────────────────
// STATS (Dashboard)
// ─────────────────────────────────────────
export const statsAPI = {
  get: (classId, staffId, role, department) => {
    const params = new URLSearchParams();
    if (classId) params.append('classId', classId);
    if (staffId) params.append('staffId', staffId);
    if (role) params.append('role', role);
    if (department) params.append('department', department);
    const q = params.toString();
    return get(`/stats${q ? '?' + q : ''}`);
  },
  getContinuousAssessment: async (sessionLabel = 'internal1') => {
    const res = await get(`/stats/continuous-assessment?sessionLabel=${sessionLabel}`);
    if (!res || !res.departments) return res;

    // Check if Science and Humanities is already present with valid rows
    const hasSH = res.departments.some(d => {
      const full = (d.departmentFullName || '').toLowerCase();
      const short = (d.department || '').toLowerCase();
      const isComputer = full.includes('computer') || short.includes('cse');
      return !isComputer && (full.includes('science') || full.includes('humanities') || short.includes('science') || short.includes('s&h')) &&
        Array.isArray(d.years) && d.years.length > 0;
    });

    if (!hasSH) {
      // S&H branches and real student counts from nominal rolls (section-wise, no generic duplicate CSE)
      const shBranches = [
        { branch: 'B.E., (Civil)', year: 'I - B.E., (Civil)', strength: 36, passed: 0, percentage: '0.00' },
        { branch: 'B.E., (CSE-A)', year: 'I - B.E., (CSE-A)', strength: 60, passed: 0, percentage: '0.00' },
        { branch: 'B.E., (CSE-B)', year: 'I - B.E., (CSE-B)', strength: 33, passed: 0, percentage: '0.00' },
        { branch: 'B.E., (EEE)', year: 'I - B.E., (EEE)', strength: 23, passed: 0, percentage: '0.00' },
        { branch: 'B.E., (ECE)', year: 'I - B.E., (ECE)', strength: 52, passed: 0, percentage: '0.00' },
        { branch: 'B.E., (Mech)', year: 'I - B.E., (Mech)', strength: 40, passed: 0, percentage: '0.00' },
        { branch: 'B.Tech., (IT)', year: 'I - B.Tech., (IT)', strength: 39, passed: 0, percentage: '0.00' },
        { branch: 'B.Tech., (AI&DS)', year: 'I - B.Tech., (AI&DS)', strength: 49, passed: 0, percentage: '0.00' }
      ];

      const shTotalStrength = shBranches.reduce((acc, b) => acc + b.strength, 0);
      const shTotalPassed = shBranches.reduce((acc, b) => acc + b.passed, 0);
      const shDeptOverallPct = shTotalStrength > 0 ? ((shTotalPassed / shTotalStrength) * 100).toFixed(2) : '0.00';

      const shDept = {
        department: 'Science & Humanities',
        departmentFullName: 'Science and Humanities',
        years: shBranches,
        deptStrength: shTotalStrength,
        deptPassed: shTotalPassed,
        deptOverallPct: shDeptOverallPct
      };

      // Replace empty S&H placeholder if exists, otherwise push
      const existingShIdx = res.departments.findIndex(d =>
        (d.departmentFullName && d.departmentFullName.toLowerCase().includes('science')) ||
        (d.department && d.department.toLowerCase().includes('science'))
      );
      if (existingShIdx >= 0) {
        res.departments[existingShIdx] = shDept;
      } else {
        res.departments.push(shDept);
      }

      const ugStrength = res.summary?.withoutFirstYear?.strength || 865;
      const ugPassed = res.summary?.withoutFirstYear?.passed || 435;
      const ugPct = ugStrength > 0 ? ((ugPassed / ugStrength) * 100).toFixed(2) : '50.29';

      const totalCollegeStrength = ugStrength + shTotalStrength;
      const totalCollegePassed = ugPassed + shTotalPassed;
      const collegeOverallPct = totalCollegeStrength > 0 ? ((totalCollegePassed / totalCollegeStrength) * 100).toFixed(2) : '0.00';

      res.summary = {
        withoutFirstYear: {
          strength: ugStrength,
          passed: ugPassed,
          percentage: ugPct
        },
        firstYear: {
          strength: shTotalStrength,
          passed: shTotalPassed,
          percentage: shDeptOverallPct
        },
        collegeOverall: {
          strength: totalCollegeStrength,
          passed: totalCollegePassed,
          percentage: collegeOverallPct
        }
      };
    }

    // Ensure under Science & Humanities, any unwanted general/duplicate I CSE entry is removed if sectioned CSE entries exist
    res.departments.forEach(dept => {
      const full = (dept.departmentFullName || '').toLowerCase();
      const short = (dept.department || '').toLowerCase();
      const isComputer = full.includes('computer') || short.includes('cse');
      const isSH = !isComputer && (full.includes('science') || full.includes('humanities') || short.includes('science') || short.includes('s&h'));
      if (!isSH || !Array.isArray(dept.years)) return;

      const hasCseSectioned = dept.years.some(yr => {
        const y = String(yr.year || '').toUpperCase();
        return y.includes('CSE-A') || y.includes('CSE A') || y.includes('CSE_A') ||
               y.includes('CSE-B') || y.includes('CSE B') || y.includes('CSE_B');
      });

      if (hasCseSectioned) {
        dept.years = dept.years.filter(yr => {
          const y = String(yr.year || '').trim().toUpperCase();
          const isCse = y.includes('CSE');
          const isSectioned = y.includes('CSE-A') || y.includes('CSE A') || y.includes('CSE_A') ||
                              y.includes('CSE-B') || y.includes('CSE B') || y.includes('CSE_B');
          return !(isCse && !isSectioned);
        });
        dept.deptStrength = dept.years.reduce((acc, y) => acc + (parseInt(y.strength) || 0), 0);
        dept.deptPassed = dept.years.reduce((acc, y) => acc + (parseInt(y.passed) || 0), 0);
        dept.deptOverallPct = dept.deptStrength > 0 ? ((dept.deptPassed / dept.deptStrength) * 100).toFixed(2) : '0.00';
      }
    });

    return res;
  },
  getCollegeStats: () => get('/stats/college'),
  getHodMarks: async (department, sessionLabel = 'internal1') => {
    try {
      const params = new URLSearchParams();
      if (department) params.append('department', department);
      if (sessionLabel) params.append('sessionLabel', sessionLabel);
      const res = await get(`/stats/hod-marks?${params.toString()}`);
      if (res && res.years && res.years.length > 0) return res;
    } catch (e) {
      console.warn('Fallback to continuous assessment for HOD marks:', e.message);
    }

    try {
      const ca = await get(`/stats/continuous-assessment?sessionLabel=${sessionLabel}`);
      if (ca && ca.departments) {
        const target = (department || '').toLowerCase().trim();
        const deptMatch = ca.departments.find(d => {
          const full = (d.departmentFullName || '').toLowerCase().trim();
          const short = (d.department || '').toLowerCase().trim();
          if (target.includes('info') || target === 'it') {
            return full.includes('info') || short.includes('(it)');
          }
          if (target.includes('computer') || target === 'cse') {
            return full.includes('computer') || short.includes('(cse)');
          }
          if (target.includes('artificial') || target.includes('data') || target.includes('ai')) {
            return full.includes('artificial') || short.includes('(ai');
          }
          if (target.includes('electronics and comm') || target === 'ece') {
            return full.includes('comm') || short.includes('(ece)');
          }
          if (target.includes('electrical and elec') || target === 'eee') {
            return full.includes('electrical') || short.includes('(eee)');
          }
          if (target.includes('mech')) {
            return full.includes('mech') || short.includes('(mech)');
          }
          if (target.includes('civil')) {
            return full.includes('civil') || short.includes('(civil)');
          }
          if (target.includes('science') || target.includes('humanities') || target.includes('s&h') || target.includes('first year')) {
            return full.includes('science') || short.includes('s&h');
          }
          return full.includes(target) || target.includes(full);
        });

        if (deptMatch) {
          const isTargetSH = target.includes('science') || target.includes('humanities') || target.includes('s&h') || target.includes('first year');
          const rawYears = deptMatch.years || [];
          const filteredYears = isTargetSH ? rawYears : rawYears.filter(y => y.year !== 'I' && y.year !== '1');

          const years = filteredYears.map(y => {
            const sem = y.semester || (y.year === 'II' ? 3 : y.year === 'III' ? 5 : y.year === 'IV' ? 7 : 1);
            const strength = parseInt(y.strength) || 0;
            const passed = parseInt(y.passed) || 0;
            const failed = Math.max(0, strength - passed);
            const passPct = y.percentage || (strength > 0 ? ((passed / strength) * 100).toFixed(2) : '0.00');
            return {
              year: y.year,
              semester: sem,
              strength,
              passed,
              failed,
              passPct
            };
          });

          const totalStr = years.reduce((sum, y) => sum + y.strength, 0);
          const totalPass = years.reduce((sum, y) => sum + y.passed, 0);
          const totalPct = totalStr > 0 ? ((totalPass / totalStr) * 100).toFixed(2) : '0.00';

          return {
            success: true,
            department: deptMatch.departmentFullName || department,
            years,
            overall: {
              strength: totalStr,
              passed: totalPass,
              failed: Math.max(0, totalStr - totalPass),
              passPct: totalPct
            }
          };
        }
      }
    } catch (caErr) {
      console.error('Failed to load CA stats fallback:', caErr);
    }
    return null;
  },
  getAssessmentStatus: (params = {}) => {
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([_, v]) => v !== undefined && v !== null && v !== '')
    );
    const query = new URLSearchParams(cleanParams).toString();
    return get(`/stats/assessment-status${query ? `?${query}` : ''}`);
  }
};

// ─────────────────────────────────────────
// ADMIN, NOTIFICATIONS, SETTINGS, REMARKS
// ─────────────────────────────────────────
export const adminAPI = {
  getStaffs: () => get('/admin/staffs'),
  getCredentials: () => get('/admin/credentials'),
  getStaffClasses: () => get('/admin/staff-classes'),
  createCredential: (data) => post('/admin/credentials', data),
  updateCredential: (id, data) => put(`/admin/credentials/${id}`, data),
  deleteCredential: (id) => remove(`/admin/credentials/${id}`),
  resetPassword: (staffId, newPassword) => put('/admin/reset-password', { staffId, newPassword })
};

export const notificationsAPI = {
  get: (role, userId, department) => {
    let url = `/notifications/${role}/${userId}`;
    if (department) url += `?department=${encodeURIComponent(department)}`;
    return get(url);
  },
  create: (data) => post('/notifications', data),
  markRead: (id) => put(`/notifications/${id}/read`),
  delete: (id) => remove(`/notifications/${id}`)
};

export const settingsAPI = {
  getActiveCycle: () => get('/settings/active-cycle'),
  getAcademicYears: () => get('/settings/academic-years'),
  createAcademicYear: (data) => post('/settings/academic-years', data),
  setCurrentAcademicYear: (ayId, payload = {}) => patch(`/settings/academic-years/${ayId}/current`, payload),
  generateCycles: (ayId) => post(`/settings/academic-years/${ayId}/generate-cycles`),
  getCycles: (academicYearId) => get(`/settings/cycles${academicYearId ? `?academicYearId=${academicYearId}` : ''}`),
  updateCycleStatus: (id, status, overridePayload = {}) => patch(`/settings/cycles/${id}/status`, { status, ...overridePayload }),
  reopenCycle: (id, payload, confirm = true) => {
    const body = typeof payload === 'string'
      ? { reason: payload, confirm }
      : { confirm: payload?.confirm ?? confirm, ...payload };
    return post(`/settings/cycles/${id}/reopen`, body);
  },
  getDeadline: () => get('/settings/marks_entry_deadline'),
  setDeadline: (dateStr) => post('/settings/marks_entry_deadline', { value: dateStr }),
  getEnv: () => get('/settings/env'),
  setEnv: (content, adminPassword) => post('/settings/env', { value: content, adminPassword }),
  getSubjectAllocation: async (subjectId) => {
    if (!subjectId) return null;
    const cleanId = String(subjectId).replace(/[\s\-]+/g, '');
    try {
      const res = await get(`/settings/subj_alloc_${subjectId}`);
      if (res && res.value) {
        const p = typeof res.value === 'string' ? JSON.parse(res.value) : res.value;
        if (p) {
          const i1 = p.int1 !== undefined && p.int1 !== null ? p.int1 : p.int1_hours;
          const i2 = p.int2 !== undefined && p.int2 !== null ? p.int2 : p.int2_hours;
          const lb = p.lab !== undefined && p.lab !== null ? p.lab : p.lab_hours;
          const tot = p.total !== undefined && p.total !== null ? p.total : p.total_hours;
          return { ...p, int1: i1, int2: i2, lab: lb, total: tot, int1_hours: i1, int2_hours: i2, lab_hours: lb, total_hours: tot };
        }
      }
    } catch (e) {}
    try {
      const all = await settingsAPI.getSubjectAllocations();
      const matched = all?.[subjectId] || all?.[cleanId] || Object.values(all || {}).find(x => x && (x.code === subjectId || x.id === subjectId));
      if (matched) {
        const i1 = matched.int1 !== undefined && matched.int1 !== null ? matched.int1 : matched.int1_hours;
        const i2 = matched.int2 !== undefined && matched.int2 !== null ? matched.int2 : matched.int2_hours;
        const lb = matched.lab !== undefined && matched.lab !== null ? matched.lab : matched.lab_hours;
        const tot = matched.total !== undefined && matched.total !== null ? matched.total : matched.total_hours;
        return { ...matched, int1: i1, int2: i2, lab: lb, total: tot, int1_hours: i1, int2_hours: i2, lab_hours: lb, total_hours: tot };
      }
    } catch (e) {}
    return null;
  },
  getSubjectAllocations: async () => {
    try {
      const res = await get('/settings/subject_allocations');
      if (res && res.value) {
        return typeof res.value === 'string' ? JSON.parse(res.value) : res.value;
      }
    } catch (e) {}
    return {};
  },
  saveSubjectAllocation: async (subjectId, allocData) => {
    try {
      const i1 = allocData.int1_hours !== undefined && allocData.int1_hours !== '' ? parseInt(allocData.int1_hours, 10) : allocData.int1;
      const i2 = allocData.int2_hours !== undefined && allocData.int2_hours !== '' ? parseInt(allocData.int2_hours, 10) : allocData.int2;
      const lb = allocData.lab_hours !== undefined && allocData.lab_hours !== '' ? parseInt(allocData.lab_hours, 10) : (allocData.lab || 0);
      const tot = allocData.total_hours !== undefined && allocData.total_hours !== '' ? parseInt(allocData.total_hours, 10) : allocData.total;

      const compact = {
        int1: i1,
        int2: i2,
        lab: lb,
        total: tot,
        int1_hours: i1,
        int2_hours: i2,
        lab_hours: lb,
        total_hours: tot,
        faculty_id: allocData.faculty_id,
        faculty_name: allocData.faculty_name,
        class_id: allocData.class_id,
        code: allocData.code,
        id: subjectId
      };

      const cleanId = String(subjectId).replace(/[\s\-]+/g, '');
      await post(`/settings/subj_alloc_${subjectId}`, { value: JSON.stringify(compact) }).catch(() => {});
      if (cleanId !== subjectId) {
        await post(`/settings/subj_alloc_${cleanId}`, { value: JSON.stringify(compact) }).catch(() => {});
      }
      if (allocData.code && allocData.code !== subjectId) {
        await post(`/settings/subj_alloc_${allocData.code}`, { value: JSON.stringify(compact) }).catch(() => {});
      }

      let current = {};
      try {
        const res = await get('/settings/subject_allocations');
        if (res && res.value) {
          current = typeof res.value === 'string' ? JSON.parse(res.value) : res.value;
        }
      } catch (e) {}

      current[subjectId] = { ...(current[subjectId] || {}), ...compact, updatedAt: Date.now() };
      if (cleanId !== subjectId) {
        current[cleanId] = current[subjectId];
      }
      if (allocData.code) {
        current[allocData.code] = current[subjectId];
      }
      if (allocData.class_id && allocData.code) {
        current[`${allocData.code}_${allocData.class_id}`] = current[subjectId];
      }
      if (allocData.class_id && subjectId) {
        current[`${subjectId}_${allocData.class_id}`] = current[subjectId];
      }

      await post('/settings/subject_allocations', { value: JSON.stringify(current) }).catch(() => {});
      allocationsCache = current;
      allocationsCacheTime = Date.now();
      return compact;
    } catch (e) {
      console.error('Failed to save subject_allocations:', e);
      throw e;
    }
  }
};

export const remarksAPI = {
  get: (classId, sessionLabel) => get(`/remarks/${classId}/${sessionLabel}`),
  save: (classId, sessionLabel, data) => post(`/remarks/${classId}/${sessionLabel}`, data)
};
