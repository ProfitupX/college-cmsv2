import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminAPI, settingsAPI, marksAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { Shield, Key, Search, Loader, AlertCircle, Save, Settings, BookMarked, Check, X, Filter, Clock, Lock, Unlock, History, RefreshCw, Calendar, PlusCircle, Star, CheckCircle2 } from 'lucide-react';

export default function AdminPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [staffs, setStaffs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [resettingId, setResettingId] = useState(null);
  const [newPassword, setNewPassword] = useState('');

  // Environment Settings State
  const [activeTab, setActiveTab] = useState('staff');
  const [envContent, setEnvContent] = useState('');
  const [envLoading, setEnvLoading] = useState(false);
  const [envSaving, setEnvSaving] = useState(false);

  // Frozen Marks Unlock Requests State
  const [unlockRequests, setUnlockRequests] = useState([]);
  const [unlocksLoading, setUnlocksLoading] = useState(false);
  const [unlockDeptFilter, setUnlockDeptFilter] = useState('all');
  const [unlockSearch, setUnlockSearch] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  // Subject Freeze / Unlock Management State
  const [subjectFreezeList, setSubjectFreezeList] = useState([]);
  const [freezeLoading, setFreezeLoading] = useState(false);
  const [freezeDeptFilter, setFreezeDeptFilter] = useState('all');
  const [freezeRegFilter, setFreezeRegFilter] = useState('all');
  const [freezeSemFilter, setFreezeSemFilter] = useState('all');
  const [freezeSessionLabel, setFreezeSessionLabel] = useState('internal1');
  const [freezeSearch, setFreezeSearch] = useState('');
  const [freezeActionLoadingId, setFreezeActionLoadingId] = useState(null);

  // Audit Log Modal State
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditSubjectTitle, setAuditSubjectTitle] = useState('');

  // Academic Assessment Cycles State (Phase 2 Lifecycle & Reopening)
  const [cycleData, setCycleData] = useState(null);
  const [cycleLoading, setCycleLoading] = useState(false);
  const [cycleError, setCycleError] = useState(null);
  const [cycleActionLoading, setCycleActionLoading] = useState(false);
  const [cycleActionMsg, setCycleActionMsg] = useState(null);
  const [reopenModalCycle, setReopenModalCycle] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenConfirm, setReopenConfirm] = useState(false);
  const [reopenSubmitting, setReopenSubmitting] = useState(false);
  const [reopenStartDate, setReopenStartDate] = useState('');
  const [reopenStartTime, setReopenStartTime] = useState('');
  const [reopenEndDate, setReopenEndDate] = useState('');
  const [reopenEndTime, setReopenEndTime] = useState('');

  // Exceptional Sequence Override Modal State (Admin Only)
  const [overrideModalCycle, setOverrideModalCycle] = useState(null);
  const [overrideUnmetPrereq, setOverrideUnmetPrereq] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideConfirm, setOverrideConfirm] = useState(false);
  const [overrideSubmitting, setOverrideSubmitting] = useState(false);

  // Dynamic Academic Year Management State
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedAyId, setSelectedAyId] = useState(null);
  const [ayModalOpen, setAyModalOpen] = useState(false);
  const [ayStartYear, setAyStartYear] = useState(new Date().getFullYear());
  const [ayGenerateCycles, setAyGenerateCycles] = useState(true);
  const [aySubmitting, setAySubmitting] = useState(false);

  // Switch Current Academic Year Modal State
  const [switchAyModalOpen, setSwitchAyModalOpen] = useState(false);
  const [switchOverrideReason, setSwitchOverrideReason] = useState('');
  const [switchSubmitting, setSwitchSubmitting] = useState(false);

  useEffect(() => {
    if (user?.role === 'admin') {
      adminAPI.getStaffs()
        .then(setStaffs)
        .catch(err => console.error(err))
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (activeTab === 'env' && user?.role === 'admin') {
      setEnvLoading(true);
      settingsAPI.getEnv()
        .then(res => setEnvContent(res.value || ''))
        .catch(err => console.error(err))
        .finally(() => setEnvLoading(false));
    }
  }, [activeTab, user]);

  const loadCycleData = (targetAyId) => {
    if (user?.role === 'admin') {
      setCycleLoading(true);
      setCycleError(null);
      settingsAPI.getAcademicYears()
        .then(ayRes => {
          const years = ayRes?.academicYears || [];
          setAcademicYears(years);

          let ayIdToLoad = targetAyId;
          if (!ayIdToLoad) {
            if (selectedAyId && years.some(y => y.id === selectedAyId)) {
              ayIdToLoad = selectedAyId;
            } else {
              const currentYear = years.find(y => y.isCurrent) || years[0];
              ayIdToLoad = currentYear?.id || null;
            }
          }
          setSelectedAyId(ayIdToLoad);

          return settingsAPI.getCycles(ayIdToLoad);
        })
        .then(res => {
          if (res && res.cycles) {
            setCycleData(res);
          } else {
            return settingsAPI.getActiveCycle().then(setCycleData);
          }
        })
        .catch(err => {
          settingsAPI.getActiveCycle()
            .then(setCycleData)
            .catch(cErr => {
              console.error('Failed to load cycles:', cErr);
              setCycleError(cErr?.message || 'Academic cycle configuration is not available.');
            });
        })
        .finally(() => setCycleLoading(false));
    }
  };

  useEffect(() => {
    if (activeTab === 'cycles' && user?.role === 'admin') {
      loadCycleData();
    }
  }, [activeTab, user]);

  const openAddAyModal = () => {
    const latestStartYear = academicYears.length > 0
      ? Math.max(...academicYears.map(y => parseInt(String(y.code).split(/[-–]/)[0], 10)).filter(n => !isNaN(n))) + 1
      : new Date().getFullYear();
    setAyStartYear(latestStartYear);
    setAyGenerateCycles(true);
    setAyModalOpen(true);
  };

  const handleCreateAySubmit = () => {
    const sYear = parseInt(ayStartYear, 10);
    const eYear = sYear + 1;
    if (isNaN(sYear) || sYear < 2000 || sYear > 2100) {
      alert('Please enter a valid 4-digit start year between 2000 and 2100.');
      return;
    }

    setAySubmitting(true);
    settingsAPI.createAcademicYear({
      startYear: sYear,
      endYear: eYear,
      generateCycles: ayGenerateCycles
    })
      .then(res => {
        setCycleActionMsg({ type: 'success', text: res.message || `Academic Year '${res.academicYear?.code}' created successfully.` });
        setAyModalOpen(false);
        loadCycleData(res.academicYear?.id);
      })
      .catch(err => {
        alert(err?.message || 'Failed to create academic year.');
      })
      .finally(() => setAySubmitting(false));
  };

  const handleGenerateCyclesForSelectedAy = () => {
    if (!selectedAyId) return;
    setCycleActionLoading(true);
    setCycleActionMsg(null);
    settingsAPI.generateCycles(selectedAyId)
      .then(res => {
        setCycleActionMsg({ type: 'success', text: res.message || 'Cycles generated successfully.' });
        loadCycleData(selectedAyId);
      })
      .catch(err => {
        setCycleActionMsg({ type: 'error', text: err?.message || 'Failed to generate cycles.' });
      })
      .finally(() => setCycleActionLoading(false));
  };

  const handleSwitchCurrentAySubmit = () => {
    if (!selectedAyId) return;
    const targetAy = academicYears.find(y => y.id === selectedAyId);
    if (!targetAy) return;

    const currentYear = academicYears.find(y => y.isCurrent);
    const currentHasActive = currentYear && Number(currentYear.activeCycleCount) > 0;

    if (currentHasActive && (!switchOverrideReason || switchOverrideReason.trim().length < 15)) {
      alert('A mandatory administrative override justification of at least 15 characters is required to switch academic years while a cycle is active.');
      return;
    }

    setSwitchSubmitting(true);
    settingsAPI.setCurrentAcademicYear(selectedAyId, {
      override: currentHasActive,
      reason: switchOverrideReason.trim()
    })
      .then(res => {
        setCycleActionMsg({ type: 'success', text: res.message || `Academic Year '${targetAy.code}' is now current.` });
        setSwitchAyModalOpen(false);
        setSwitchOverrideReason('');
        loadCycleData(selectedAyId);
      })
      .catch(err => {
        alert(err?.message || 'Failed to designate current academic year.');
      })
      .finally(() => setSwitchSubmitting(false));
  };

  const handleCycleStatusTransition = (cycleId, targetStatus) => {
    if (!window.confirm(`Are you sure you want to transition this assessment cycle to ${targetStatus}?`)) {
      return;
    }
    setCycleActionLoading(true);
    setCycleActionMsg(null);
    settingsAPI.updateCycleStatus(cycleId, targetStatus)
      .then(res => {
        setCycleActionMsg({ type: 'success', text: res.message || `Cycle transitioned to ${targetStatus} successfully.` });
        loadCycleData(selectedAyId);
      })
      .catch(err => {
        if (err?.code?.startsWith('SEQUENCE_VIOLATION_') || err?.canOverride) {
          const targetCycle = (cycleData?.cycles || []).find(c => c.id === cycleId);
          setOverrideModalCycle(targetCycle || { id: cycleId, name: `Cycle #${cycleId}`, cycle_type: 'CYCLE' });
          setOverrideUnmetPrereq(err?.unmetPrerequisite || err?.error || err?.message || 'Sequence prerequisite not satisfied.');
          setOverrideReason('');
          setOverrideConfirm(false);
        } else {
          setCycleActionMsg({ type: 'error', text: err?.message || `Failed to transition cycle to ${targetStatus}.` });
        }
      })
      .finally(() => setCycleActionLoading(false));
  };

  const handleOverrideSubmit = () => {
    if (!overrideModalCycle || !overrideConfirm || overrideReason.trim().length < 15) return;
    setOverrideSubmitting(true);
    settingsAPI.updateCycleStatus(overrideModalCycle.id, 'ACTIVE', {
      override: true,
      overrideConfirm: true,
      reason: overrideReason.trim()
    })
      .then(res => {
        setCycleActionMsg({
          type: 'success',
          text: `Assessment cycle '${overrideModalCycle.name}' activated with Admin Exceptional Sequence Override. Recorded reason: "${overrideReason.trim()}".`
        });
        setOverrideModalCycle(null);
        setOverrideReason('');
        setOverrideConfirm(false);
        loadCycleData(selectedAyId);
      })
      .catch(err => {
        alert(err?.message || 'Failed to execute sequence override.');
      })
      .finally(() => setOverrideSubmitting(false));
  };

  const formatLocalDate = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const formatLocalTime = (d) => {
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  };

  const openReopenModal = (cycle) => {
    const now = new Date();
    const defaultEnd = new Date(now.getTime() + 48 * 60 * 60 * 1000); // 48-hour convenient default
    setReopenModalCycle(cycle);
    setReopenReason('');
    setReopenConfirm(false);
    setReopenStartDate(formatLocalDate(now));
    setReopenStartTime(formatLocalTime(now));
    setReopenEndDate(formatLocalDate(defaultEnd));
    setReopenEndTime(formatLocalTime(defaultEnd));
  };

  const closeReopenModal = () => {
    setReopenModalCycle(null);
    setReopenReason('');
    setReopenConfirm(false);
    setReopenStartDate('');
    setReopenStartTime('');
    setReopenEndDate('');
    setReopenEndTime('');
  };

  const getReopenDurationInfo = () => {
    if (!reopenStartDate || !reopenStartTime || !reopenEndDate || !reopenEndTime) return null;
    const start = new Date(`${reopenStartDate}T${reopenStartTime}`);
    const end = new Date(`${reopenEndDate}T${reopenEndTime}`);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return { error: 'Invalid date or time.' };

    const diffMs = end.getTime() - start.getTime();
    if (diffMs <= 0) return { error: 'Reopening end date/time must be strictly later than start date/time.' };

    const isPast = start.getTime() < Date.now() - 10 * 60 * 1000;
    if (isPast) return { error: 'Reopening start date/time cannot be in the past.' };

    const totalHours = Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10;
    const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

    const parts = [];
    if (days > 0) parts.push(`${days} day${days > 1 ? 's' : ''}`);
    if (hours > 0) parts.push(`${hours} hr${hours > 1 ? 's' : ''}`);
    if (mins > 0 && days === 0) parts.push(`${mins} min`);
    if (parts.length === 0) parts.push(`${totalHours} hours`);

    return {
      durationStr: parts.join(', '),
      totalHours,
      start,
      end,
      isValid: true
    };
  };

  const handleReopenSubmit = () => {
    if (!reopenModalCycle) return;
    const durationInfo = getReopenDurationInfo();
    if (!durationInfo || !durationInfo.isValid) {
      alert(durationInfo?.error || 'A valid reopening schedule (start and expiry) is required.');
      return;
    }
    if (reopenReason.trim().length < 15) {
      alert('A mandatory audit justification of at least 15 characters is required.');
      return;
    }
    if (!reopenConfirm) {
      alert('Please check the confirmation box to authorize exceptional reopening.');
      return;
    }

    setReopenSubmitting(true);
    settingsAPI.reopenCycle(reopenModalCycle.id, {
      startDate: reopenStartDate,
      startTime: reopenStartTime,
      endDate: reopenEndDate,
      endTime: reopenEndTime,
      reason: reopenReason.trim(),
      confirm: true
    })
      .then(res => {
        setCycleActionMsg({ type: 'success', text: res.message || 'Assessment cycle reopened successfully.' });
        closeReopenModal();
        loadCycleData(selectedAyId);
      })
      .catch(err => {
        alert(err?.message || 'Failed to reopen assessment cycle.');
      })
      .finally(() => setReopenSubmitting(false));
  };

  const loadUnlockRequests = () => {
    if (user?.role === 'admin') {
      setUnlocksLoading(true);
      marksAPI.getUnlockRequests()
        .then(res => setUnlockRequests(Array.isArray(res) ? res : []))
        .catch(err => console.error(err))
        .finally(() => setUnlocksLoading(false));
    }
  };

  useEffect(() => {
    if (user?.role === 'admin') {
      loadUnlockRequests();
    }
  }, [user]);

  useEffect(() => {
    if (activeTab === 'unlocks' && user?.role === 'admin') {
      loadUnlockRequests();
    }
  }, [activeTab]);

  const loadSubjectFreezeStatus = () => {
    if (user?.role === 'admin') {
      setFreezeLoading(true);
      marksAPI.getSubjectFreezeStatus({
        sessionLabel: freezeSessionLabel,
        department: freezeDeptFilter !== 'all' ? freezeDeptFilter : undefined,
        regulation: freezeRegFilter !== 'all' ? freezeRegFilter : undefined,
        semester: freezeSemFilter !== 'all' ? freezeSemFilter : undefined
      })
        .then(res => setSubjectFreezeList(Array.isArray(res) ? res : []))
        .catch(err => console.error(err))
        .finally(() => setFreezeLoading(false));
    }
  };

  useEffect(() => {
    if (activeTab === 'subject_freeze' && user?.role === 'admin') {
      loadSubjectFreezeStatus();
    }
  }, [activeTab, freezeSessionLabel, freezeDeptFilter, freezeRegFilter, freezeSemFilter]);

  const handleToggleSubjectFreeze = async (subject, action) => {
    setFreezeActionLoadingId(subject.subject_id);
    try {
      const res = await marksAPI.toggleSubjectFreeze({
        subjectId: subject.subject_id,
        sessionLabel: freezeSessionLabel,
        action
      });
      alert(res.message || `Subject marks ${action === 'freeze' ? 'frozen' : 'unlocked'} successfully.`);
      loadSubjectFreezeStatus();
    } catch (err) {
      alert('Failed to update freeze status: ' + (err.message || 'Unknown error'));
    } finally {
      setFreezeActionLoadingId(null);
    }
  };

  const handleViewAuditLog = async (sessionId, title) => {
    if (!sessionId) {
      alert('No marks session has been recorded for this subject yet.');
      return;
    }
    setAuditSubjectTitle(title);
    setAuditModalOpen(true);
    setAuditLoading(true);
    try {
      const logs = await marksAPI.getAuditLogs(sessionId);
      setAuditLogs(Array.isArray(logs) ? logs : []);
    } catch (err) {
      alert('Failed to load audit logs: ' + err.message);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleAdminApproveUnlock = async (reqId, sessId, action) => {
    setActionLoadingId(reqId);
    try {
      const res = await marksAPI.approveUnlock({
        requestId: reqId,
        sessionId: sessId,
        action
      });
      alert(res.message || (action === 'approve' ? 'Marks sheet unlocked successfully.' : 'Unlock request rejected.'));
      loadUnlockRequests();
    } catch (err) {
      alert('Failed to process unlock action: ' + (err.message || 'Unknown error'));
    } finally {
      setActionLoadingId(null);
    }
  };

  if (user?.role !== 'admin') {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: 'var(--danger)' }}>
        <Shield size={48} />
        <h2>Access Denied</h2>
        <p>You do not have administrative privileges to view this page.</p>
      </div>
    );
  }

  const handleResetPassword = async (staffId) => {
    if (!newPassword) return alert('Please enter a new password');
    try {
      await adminAPI.resetPassword(staffId, newPassword);
      alert('Password reset successfully!');
      setResettingId(null);
      setNewPassword('');
    } catch (err) {
      alert('Failed to reset password.');
    }
  };

  const handleSaveEnv = async () => {
    if (!window.confirm('WARNING: If you enter incorrect database credentials, the system will lose its connection. Are you sure you want to proceed?')) return;
    setEnvSaving(true);
    try {
      const res = await settingsAPI.setEnv(envContent, "");
      alert(res.message || '.env saved successfully!');
    } catch (err) {
      alert(err.message || 'Failed to save .env file.');
    } finally {
      setEnvSaving(false);
    }
  };

  const renderCycleCard = (cycle) => {
    const isReopened = Boolean(cycle.reopening_expires_at);
    const isExpired = isReopened && (new Date(cycle.reopening_expires_at).getTime() < Date.now());

    const allCycles = cycleData?.cycles || [];
    const odd1 = allCycles.find(c => c.cycle_type === 'ODD_INTERNAL_1');
    const odd2 = allCycles.find(c => c.cycle_type === 'ODD_INTERNAL_2');
    const isCompleted = (c) => c && ['COMPLETED', 'LOCKED', 'ARCHIVED'].includes(c.status);

    let sequencePrerequisiteMsg = null;
    if (cycle.cycle_type.startsWith('EVEN_') && (!isCompleted(odd1) || !isCompleted(odd2))) {
      sequencePrerequisiteMsg = 'Requires both ODD IA1 and ODD IA2 to be Completed or Locked';
    }

    return (
      <div key={cycle.id} style={{
        background: 'var(--bg)',
        border: '1px solid var(--border-solid)',
        borderRadius: '8px',
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
            {cycle.name}
          </span>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            {isReopened && (
              <span style={{
                fontSize: '0.7rem',
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: '6px',
                background: isExpired ? '#FEE2E2' : '#FEF3C7',
                color: isExpired ? '#B91C1C' : '#92400E',
                border: '1px solid var(--border-solid)'
              }}>
                {isExpired ? 'Reopen Expired' : 'Reopened Window Active'}
              </span>
            )}
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: '6px',
              background: cycle.status === 'ACTIVE' ? '#D1FAE5' : cycle.status === 'LOCKED' ? '#F3E8FF' : cycle.status === 'COMPLETED' ? '#FEF3C7' : '#EFF6FF',
              color: cycle.status === 'ACTIVE' ? '#065F46' : cycle.status === 'LOCKED' ? '#6B21A8' : cycle.status === 'COMPLETED' ? '#92400E' : '#1D4ED8',
              border: '1px solid var(--border-solid)'
            }}>
              {cycle.status}
            </span>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 12px', fontSize: '0.82rem' }}>
          <span style={{ color: 'var(--text-muted)' }}>Type:</span>
          <span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{cycle.cycle_type}</span>
          <span style={{ color: 'var(--text-muted)' }}>Deadline:</span>
          <span style={{ fontWeight: 600 }}>{cycle.marks_entry_deadline ? new Date(cycle.marks_entry_deadline).toLocaleString('en-IN') : 'Not Set'}</span>
          {isReopened && (
            <>
              <span style={{ color: 'var(--text-muted)' }}>Reopen Expiry:</span>
              <span style={{ fontWeight: 600, color: isExpired ? '#DC2626' : '#D97706' }}>
                {new Date(cycle.reopening_expires_at).toLocaleString('en-IN')}
              </span>
            </>
          )}
          <span style={{ color: 'var(--text-muted)' }}>Cycle ID:</span>
          <span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{cycle.id}</span>
        </div>

        {sequencePrerequisiteMsg && cycle.status === 'PLANNED' && (
          <div style={{
            fontSize: '0.74rem',
            color: '#B45309',
            background: '#FEF3C7',
            border: '1px solid #FCD34D',
            padding: '6px 10px',
            borderRadius: '6px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px'
          }}>
            <span>⏳ Prerequisite: {sequencePrerequisiteMsg}</span>
            <button
              onClick={() => {
                setOverrideModalCycle(cycle);
                setOverrideUnmetPrereq(sequencePrerequisiteMsg);
                setOverrideReason('');
                setOverrideConfirm(false);
              }}
              style={{
                background: '#DC2626',
                color: '#fff',
                border: 'none',
                borderRadius: '4px',
                padding: '3px 8px',
                fontSize: '0.72rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              title="Override this institutional sequence restriction (Admin only)"
            >
              Override Sequence Restriction
            </button>
          </div>
        )}

        {/* Phase 2 Interactive Lifecycle Controls */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px', paddingTop: '10px', borderTop: '1px solid var(--border-solid)' }}>
          {cycle.status === 'PLANNED' && (
            <button
              disabled={cycleActionLoading}
              onClick={() => handleCycleStatusTransition(cycle.id, 'ACTIVE')}
              style={{ background: '#10B981', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
            >
              Activate Cycle
            </button>
          )}
          {cycle.status === 'ACTIVE' && (
            <>
              <button
                disabled={cycleActionLoading}
                onClick={() => handleCycleStatusTransition(cycle.id, 'COMPLETED')}
                style={{ background: '#F59E0B', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
              >
                Complete Cycle
              </button>
              <button
                disabled={cycleActionLoading}
                onClick={() => handleCycleStatusTransition(cycle.id, 'LOCKED')}
                style={{ background: '#6B7280', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
              >
                Lock Cycle
              </button>
            </>
          )}
          {cycle.status === 'COMPLETED' && (
            <>
              <button
                disabled={cycleActionLoading}
                onClick={() => handleCycleStatusTransition(cycle.id, 'LOCKED')}
                style={{ background: '#6B7280', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
              >
                Lock Cycle
              </button>
              <button
                disabled={cycleActionLoading}
                onClick={() => openReopenModal(cycle)}
                style={{ background: 'rgba(99, 102, 241, 0.1)', color: '#4F46E5', border: '1px solid rgba(99, 102, 241, 0.3)', borderRadius: '6px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
              >
                Exceptional Reopen
              </button>
            </>
          )}
          {cycle.status === 'LOCKED' && (
            <button
              disabled={cycleActionLoading}
              onClick={() => openReopenModal(cycle)}
              style={{ background: 'rgba(99, 102, 241, 0.1)', color: '#4F46E5', border: '1px solid rgba(99, 102, 241, 0.3)', borderRadius: '6px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
            >
              Exceptional Reopen
            </button>
          )}
        </div>
      </div>
    );
  };

  const filteredStaffs = staffs.filter(s => {
    const q = search.toLowerCase();
    const matchName = s.name ? s.name.toLowerCase().includes(q) : false;
    const matchEmail = s.email ? s.email.toLowerCase().includes(q) : false;
    const matchDept = s.department ? s.department.toLowerCase().includes(q) : false;
    const matchesSearch = !q || matchName || matchEmail || matchDept;
    if (!matchesSearch) return false;

    if (statusFilter === 'changed') return !!s.is_password_changed;
    return true;
  });

  const filteredUnlockRequests = unlockRequests.filter(r => {
    const q = (unlockSearch || '').toLowerCase().trim();
    const matchName = r.staff_name ? r.staff_name.toLowerCase().includes(q) : false;
    const matchSubCode = r.subject_code ? r.subject_code.toLowerCase().includes(q) : false;
    const matchSubName = r.subject_name ? r.subject_name.toLowerCase().includes(q) : false;
    const matchClass = r.class_name ? r.class_name.toLowerCase().includes(q) : false;
    const matchReason = r.reason ? r.reason.toLowerCase().includes(q) : false;
    const matchesSearch = !q || matchName || matchSubCode || matchSubName || matchClass || matchReason;
    if (!matchesSearch) return false;

    if (unlockDeptFilter !== 'all') {
      const d = unlockDeptFilter.toLowerCase();
      const subDept = (r.subject_department || '').toLowerCase();
      const staffDept = (r.staff_department || '').toLowerCase();
      return subDept.includes(d) || staffDept.includes(d);
    }
    return true;
  });

  const filteredSubjectFreezeList = subjectFreezeList.filter(item => {
    if (!freezeSearch) return true;
    const q = freezeSearch.toLowerCase().trim();
    const code = (item.subject_code || '').toLowerCase();
    const name = (item.subject_name || '').toLowerCase();
    const cName = (item.class_name || '').toLowerCase();
    const sName = (item.staff_name || '').toLowerCase();
    return code.includes(q) || name.includes(q) || cName.includes(q) || sName.includes(q);
  });

  const changedCount = staffs.filter(s => s.is_password_changed).length;

  return (
    <div style={{ padding: '24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
        <Shield size={28} color="#6C63FF" />
        <h2 style={{ margin: 0 }}>System Administrator Panel</h2>
      </div>

      <div style={{ display: 'flex', gap: '16px', marginBottom: '20px', flexWrap: 'wrap' }}>
        <button 
          onClick={() => setActiveTab('staff')}
          style={{ 
            background: activeTab === 'staff' ? 'var(--primary)' : 'var(--surface)', 
            color: activeTab === 'staff' ? '#fff' : 'var(--text-primary)', 
            border: '1px solid var(--border-solid)', borderRadius: '8px', padding: '10px 16px', 
            cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' 
          }}
        >
          <Shield size={16} /> Staff Management
        </button>
        <button
          onClick={() => setActiveTab('unlocks')}
          style={{
            background: activeTab === 'unlocks' ? 'var(--primary)' : 'var(--surface)',
            color: activeTab === 'unlocks' ? '#fff' : 'var(--text-primary)',
            border: '1px solid var(--border-solid)', borderRadius: '8px', padding: '10px 16px',
            cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <Key size={16} color="#D97706" /> Frozen Marks Unlock Requests ({unlockRequests.length})
        </button>
        <button
          onClick={() => setActiveTab('subject_freeze')}
          style={{
            background: activeTab === 'subject_freeze' ? 'var(--primary)' : 'var(--surface)',
            color: activeTab === 'subject_freeze' ? '#fff' : 'var(--text-primary)',
            border: '1px solid var(--border-solid)', borderRadius: '8px', padding: '10px 16px',
            cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <Lock size={16} color="#3B82F6" /> Subject Freeze/Unlock Management
        </button>
        <button
          onClick={() => setActiveTab('cycles')}
          style={{
            background: activeTab === 'cycles' ? 'var(--primary)' : 'var(--surface)',
            color: activeTab === 'cycles' ? '#fff' : 'var(--text-primary)',
            border: '1px solid var(--border-solid)', borderRadius: '8px', padding: '10px 16px',
            cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <Calendar size={16} color={activeTab === 'cycles' ? '#fff' : '#10B981'} /> Academic Cycles
        </button>
        <button
          onClick={() => setActiveTab('env')}
          style={{ 
            background: activeTab === 'env' ? 'var(--primary)' : 'var(--surface)', 
            color: activeTab === 'env' ? '#fff' : 'var(--text-primary)', 
            border: '1px solid var(--border-solid)', borderRadius: '8px', padding: '10px 16px', 
            cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' 
          }}
        >
          <Settings size={16} /> Environment Settings (.env)
        </button>
        <button 
          onClick={() => navigate('/admin/staff-classes')}
          style={{ 
            background: 'var(--surface)', 
            color: 'var(--text-primary)', 
            border: '1px solid var(--border-solid)', borderRadius: '8px', padding: '10px 16px', 
            cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px',
            marginLeft: 'auto'
          }}
        >
          <BookMarked size={16} color="#6366f1" /> Go to Staff Classes Directory →
        </button>
      </div>

      <div style={{ 
        background: 'var(--surface)', borderRadius: '12px', padding: '20px', 
        boxShadow: 'var(--shadow-sm)', border: '1px solid var(--border-solid)' 
      }}>
        {activeTab === 'staff' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>Staff Account & Security Management</h3>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => setStatusFilter('all')}
                    style={{
                      padding: '4px 10px', borderRadius: '16px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
                      border: '1px solid var(--border-solid)',
                      background: 'var(--primary)',
                      color: '#fff'
                    }}
                  >
                    All Staff Directory ({staffs.length})
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--bg)', padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)' }}>
                <Search size={16} color="var(--text-muted)" />
                <input 
                  type="text" 
                  placeholder="Search staff..." 
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: '0.9rem' }}
                />
              </div>
            </div>

            {loading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '20px' }}>
                <Loader size={20} className="spinner" /> Loading staff directory...
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-solid)' }}>
                    <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Name</th>
                    <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Email</th>
                    <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Department</th>
                    <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Role</th>
                    <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Account Status</th>
                    <th style={{ padding: '12px 8px', color: 'var(--text-muted)', textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStaffs.map(staff => (
                    <tr key={staff.id} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                      <td style={{ padding: '12px 8px', fontWeight: 600 }}>{staff.name}</td>
                      <td style={{ padding: '12px 8px', color: 'var(--text-secondary)' }}>{staff.email}</td>
                      <td style={{ padding: '12px 8px', color: 'var(--text-secondary)' }}>{staff.department || 'IT'}</td>
                      <td style={{ padding: '12px 8px' }}>
                        <span style={{ 
                          padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600,
                          background: staff.role === 'hod' ? '#FEF3C7' : '#E0E7FF',
                          color: staff.role === 'hod' ? '#B45309' : '#4338CA'
                        }}>
                          {staff.role.toUpperCase()}
                        </span>
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <span style={{ 
                          padding: '3px 10px', borderRadius: '12px', fontSize: '0.75rem', fontWeight: 600,
                          background: '#DCFCE7', color: '#15803D', border: '1px solid #86EFAC',
                          display: 'inline-flex', alignItems: 'center', gap: '4px'
                        }}>
                          ● Active Account
                        </span>
                      </td>
                      <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                        {resettingId === staff.id ? (
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                            <input 
                              type="password" 
                              placeholder="New Password"
                              value={newPassword}
                              onChange={e => setNewPassword(e.target.value)}
                              style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #ccc' }}
                            />
                            <button onClick={() => handleResetPassword(staff.id)} style={{ background: '#10B981', color: '#fff', border: 'none', borderRadius: '4px', padding: '4px 8px', cursor: 'pointer' }}>Save</button>
                            <button onClick={() => {setResettingId(null); setNewPassword('');}} style={{ background: '#EF4444', color: '#fff', border: 'none', borderRadius: '4px', padding: '4px 8px', cursor: 'pointer' }}>Cancel</button>
                          </div>
                        ) : (
                          <button 
                            onClick={() => setResettingId(staff.id)}
                            style={{ background: 'transparent', border: '1px solid var(--border-solid)', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto' }}
                          >
                            <Key size={14} /> Reset Password
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredStaffs.length === 0 && (
                    <tr>
                      <td colSpan="5" style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No staff members found matching "{search}"
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </>
        ) : activeTab === 'unlocks' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>Frozen Marks Unlock Request Management</h3>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Review, approve, or reject marks unlock requests across all eight college departments.
                </span>
              </div>

              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Filter size={16} color="var(--text-muted)" />
                  <select
                    value={unlockDeptFilter}
                    onChange={(e) => setUnlockDeptFilter(e.target.value)}
                    aria-label="Filter unlock requests by department"
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-solid)',
                      background: 'var(--bg)',
                      color: 'var(--text-primary)',
                      fontSize: '0.85rem',
                      fontWeight: 600
                    }}
                  >
                    <option value="all">All Departments (8)</option>
                    <option value="Computer Science and Engineering">Computer Science and Engineering (CSE)</option>
                    <option value="Information Technology">Information Technology (IT)</option>
                    <option value="Artificial Intelligence and Data Science">Artificial Intelligence and Data Science (AI&DS)</option>
                    <option value="Electronics and Communication Engineering">Electronics and Communication Engineering (ECE)</option>
                    <option value="Electrical and Electronics Engineering">Electrical and Electronics Engineering (EEE)</option>
                    <option value="Civil Engineering">Civil Engineering (Civil)</option>
                    <option value="Mechanical Engineering">Mechanical Engineering (Mech)</option>
                    <option value="Science and Humanities">Science and Humanities (S&H)</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--bg)', padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)' }}>
                  <Search size={16} color="var(--text-muted)" />
                  <input
                    type="text"
                    placeholder="Search faculty, subject, class..."
                    value={unlockSearch}
                    onChange={e => setUnlockSearch(e.target.value)}
                    style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: '0.9rem', width: '220px' }}
                  />
                </div>
              </div>
            </div>

            {unlocksLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '24px' }}>
                <Loader size={20} className="spinner" /> Loading unlock requests...
              </div>
            ) : filteredUnlockRequests.length === 0 ? (
              <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.95rem' }}>
                <Clock size={32} style={{ display: 'block', margin: '0 auto 10px', opacity: 0.5 }} />
                No pending frozen marks unlock requests found{unlockDeptFilter !== 'all' ? ` for ${unlockDeptFilter}` : ' across all departments'}.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-solid)' }}>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Faculty</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Subject</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Class &amp; Reg</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Reason</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Requested On</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUnlockRequests.map((req) => {
                      const is2021 = req.regulation === '2021' || req.class_year === 'III' || req.class_year === 'IV' || (req.class_semester && parseInt(req.class_semester, 10) >= 5);
                      const regLabel = is2021 ? '2021' : '2025';
                      const isBusy = actionLoadingId === req.id;
                      return (
                        <tr key={req.id} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                          <td style={{ padding: '12px 8px' }}>
                            <div style={{ fontWeight: 600 }}>{req.staff_name}</div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{req.staff_department || 'Faculty'}</div>
                          </td>
                          <td style={{ padding: '12px 8px' }}>
                            <div style={{ fontWeight: 600 }}>{req.subject_code ? `${req.subject_code} ` : ''}{req.subject_name}</div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--primary)' }}>[{req.subject_department || 'Department'}]</div>
                          </td>
                          <td style={{ padding: '12px 8px' }}>
                            <div style={{ fontWeight: 500 }}>{req.class_name}</div>
                            <div style={{ marginTop: '2px' }}>
                              <span style={{
                                background: is2021 ? '#EEF2FF' : '#ECFDF5',
                                color: is2021 ? '#4F46E5' : '#059669',
                                border: `1px solid ${is2021 ? '#C7D2FE' : '#A7F3D0'}`,
                                padding: '1px 8px',
                                borderRadius: '10px',
                                fontSize: '0.74rem',
                                fontWeight: 700
                              }}>
                                Regulation {regLabel}
                              </span>
                              {req.session_label && (
                                <span style={{ marginLeft: '6px', fontSize: '0.8rem', opacity: 0.8 }}>({req.session_label})</span>
                              )}
                            </div>
                          </td>
                          <td style={{ padding: '12px 8px', maxWidth: '240px', fontSize: '0.85rem' }}>
                            "{req.reason}"
                          </td>
                          <td style={{ padding: '12px 8px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                            {req.requested_at ? (
                              <>
                                <div>{new Date(req.requested_at).toLocaleDateString()}</div>
                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{new Date(req.requested_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                              </>
                            ) : '-'}
                          </td>
                          <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '8px', justifyContent: 'flex-end' }}>
                              <button
                                onClick={() => handleAdminApproveUnlock(req.id, req.session_id, 'approve')}
                                disabled={isBusy}
                                style={{
                                  background: '#10B981',
                                  color: '#fff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  padding: '6px 12px',
                                  cursor: 'pointer',
                                  fontWeight: 600,
                                  fontSize: '0.8rem',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px'
                                }}
                              >
                                <Check size={14} /> Approve Unlock
                              </button>
                              <button
                                onClick={() => handleAdminApproveUnlock(req.id, req.session_id, 'reject')}
                                disabled={isBusy}
                                style={{
                                  background: '#EF4444',
                                  color: '#fff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  padding: '6px 12px',
                                  cursor: 'pointer',
                                  fontWeight: 600,
                                  fontSize: '0.8rem',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px'
                                }}
                              >
                                <X size={14} /> Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : activeTab === 'subject_freeze' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '14px' }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Lock size={20} color="#3B82F6" />
                  Subject Freeze &amp; Marks Editing Management
                </h3>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Directly freeze or unlock continuous assessment marks sheets across all eight departments and regulations without faculty requests.
                </span>
              </div>

              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  onClick={loadSubjectFreezeStatus}
                  disabled={freezeLoading}
                  style={{
                    background: 'var(--surface)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-solid)',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                  title="Refresh subject statuses"
                >
                  <RefreshCw size={14} className={freezeLoading ? 'spinner' : ''} /> Refresh
                </button>
              </div>
            </div>

            {/* Filter Controls Bar */}
            <div style={{
              background: 'var(--bg)',
              border: '1px solid var(--border-solid)',
              borderRadius: '10px',
              padding: '14px 16px',
              marginBottom: '20px',
              display: 'flex',
              gap: '12px',
              alignItems: 'center',
              flexWrap: 'wrap'
            }}>
              {/* Session Selector */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Assessment:</span>
                <select
                  value={freezeSessionLabel}
                  onChange={(e) => setFreezeSessionLabel(e.target.value)}
                  aria-label="Filter by assessment session"
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-solid)',
                    background: 'var(--surface)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: 700
                  }}
                >
                  <option value="internal1">Internal 1 (CA-1)</option>
                  <option value="internal2">Internal 2 (CA-2)</option>
                </select>
              </div>

              {/* Department Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Filter size={15} color="var(--text-muted)" />
                <select
                  value={freezeDeptFilter}
                  onChange={(e) => setFreezeDeptFilter(e.target.value)}
                  aria-label="Filter subjects by department"
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-solid)',
                    background: 'var(--surface)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: 600
                  }}
                >
                  <option value="all">All Departments (8)</option>
                  <option value="Computer Science and Engineering">Computer Science and Engineering (CSE)</option>
                  <option value="Information Technology">Information Technology (IT)</option>
                  <option value="Artificial Intelligence and Data Science">Artificial Intelligence and Data Science (AI&DS)</option>
                  <option value="Electronics and Communication Engineering">Electronics and Communication Engineering (ECE)</option>
                  <option value="Electrical and Electronics Engineering">Electrical and Electronics Engineering (EEE)</option>
                  <option value="Civil Engineering">Civil Engineering (Civil)</option>
                  <option value="Mechanical Engineering">Mechanical Engineering (Mech)</option>
                  <option value="Science and Humanities">Science and Humanities (S&H)</option>
                </select>
              </div>

              {/* Regulation Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <select
                  value={freezeRegFilter}
                  onChange={(e) => setFreezeRegFilter(e.target.value)}
                  aria-label="Filter subjects by regulation"
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-solid)',
                    background: 'var(--surface)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: 600
                  }}
                >
                  <option value="all">All Regulations</option>
                  <option value="2025">Regulation 2025 (Years I &amp; II)</option>
                  <option value="2021">Regulation 2021 (Years III &amp; IV)</option>
                </select>
              </div>

              {/* Semester Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <select
                  value={freezeSemFilter}
                  onChange={(e) => setFreezeSemFilter(e.target.value)}
                  aria-label="Filter subjects by semester"
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-solid)',
                    background: 'var(--surface)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: 600
                  }}
                >
                  <option value="all">All Semesters</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                    <option key={s} value={s}>Semester {s}</option>
                  ))}
                </select>
              </div>

              {/* Search */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                background: 'var(--surface)',
                padding: '6px 12px',
                borderRadius: '6px',
                border: '1px solid var(--border-solid)',
                marginLeft: 'auto'
              }}>
                <Search size={15} color="var(--text-muted)" />
                <input
                  type="text"
                  placeholder="Search code, name, class..."
                  value={freezeSearch}
                  onChange={e => setFreezeSearch(e.target.value)}
                  style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: '0.85rem', width: '180px' }}
                />
              </div>
            </div>

            {/* Quick Status Count Metrics */}
            <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
              <div style={{ background: 'var(--bg)', padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--border-solid)', fontSize: '0.82rem', fontWeight: 600 }}>
                Showing: <strong>{filteredSubjectFreezeList.length}</strong> subjects
              </div>
              <div style={{ background: '#FEE2E2', color: '#991B1B', padding: '8px 14px', borderRadius: '8px', border: '1px solid #FECACA', fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Lock size={13} /> Frozen &amp; Locked: {filteredSubjectFreezeList.filter(s => s.is_frozen).length}
              </div>
              <div style={{ background: '#ECFDF5', color: '#065F46', padding: '8px 14px', borderRadius: '8px', border: '1px solid #A7F3D0', fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Unlock size={13} /> Unlocked (Editable): {filteredSubjectFreezeList.filter(s => !s.is_frozen).length}
              </div>
            </div>

            {freezeLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '24px' }}>
                <Loader size={20} className="spinner" /> Loading subject statuses across departments...
              </div>
            ) : filteredSubjectFreezeList.length === 0 ? (
              <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.95rem' }}>
                <Clock size={32} style={{ display: 'block', margin: '0 auto 10px', opacity: 0.5 }} />
                No subjects found matching the selected filters.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-solid)' }}>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Subject</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Class &amp; Regulation</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Assessment</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>Current Status</th>
                      <th style={{ padding: '12px 8px', color: 'var(--text-muted)', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSubjectFreezeList.map((sub) => {
                      const is2021 = sub.regulation === '2021';
                      const isBusy = freezeActionLoadingId === sub.subject_id;
                      return (
                        <tr key={sub.subject_id} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                          <td style={{ padding: '12px 8px' }}>
                            <div style={{ fontWeight: 600 }}>{sub.subject_code} — {sub.subject_name}</div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--primary)', marginTop: '2px' }}>
                              [{sub.subject_department}]
                            </div>
                          </td>
                          <td style={{ padding: '12px 8px' }}>
                            <div style={{ fontWeight: 500 }}>{sub.class_name}</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                              <span style={{
                                background: is2021 ? '#EEF2FF' : '#ECFDF5',
                                color: is2021 ? '#4F46E5' : '#059669',
                                border: `1px solid ${is2021 ? '#C7D2FE' : '#A7F3D0'}`,
                                padding: '1px 8px',
                                borderRadius: '10px',
                                fontSize: '0.74rem',
                                fontWeight: 700
                              }}>
                                Regulation {sub.regulation}
                              </span>
                              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                Sem {sub.semester || sub.class_semester || sub.subject_semester}
                              </span>
                            </div>
                          </td>
                          <td style={{ padding: '12px 8px', fontSize: '0.85rem' }}>
                            <strong>{freezeSessionLabel === 'internal2' ? 'Internal 2 (CA-2)' : 'Internal 1 (CA-1)'}</strong>
                          </td>
                          <td style={{ padding: '12px 8px' }}>
                            {sub.is_frozen ? (
                              <span style={{
                                background: '#FEE2E2',
                                color: '#DC2626',
                                border: '1px solid #FECACA',
                                padding: '3px 10px',
                                borderRadius: '12px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px'
                              }}>
                                <Lock size={12} /> Frozen &amp; Locked
                              </span>
                            ) : (
                              <span style={{
                                background: '#ECFDF5',
                                color: '#059669',
                                border: '1px solid #A7F3D0',
                                padding: '3px 10px',
                                borderRadius: '12px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px'
                              }}>
                                <Unlock size={12} /> Unlocked (Editable)
                              </span>
                            )}
                            {sub.session_updated_at && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                                Updated: {new Date(sub.session_updated_at).toLocaleDateString()}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '8px', justifyContent: 'flex-end', alignItems: 'center' }}>
                              {sub.is_frozen ? (
                                <button
                                  onClick={() => handleToggleSubjectFreeze(sub, 'unlock')}
                                  disabled={isBusy}
                                  style={{
                                    background: '#10B981',
                                    color: '#fff',
                                    border: 'none',
                                    borderRadius: '6px',
                                    padding: '6px 12px',
                                    cursor: isBusy ? 'not-allowed' : 'pointer',
                                    opacity: isBusy ? 0.6 : 1,
                                    fontWeight: 600,
                                    fontSize: '0.8rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '5px'
                                  }}
                                >
                                  {isBusy ? <Loader size={13} className="spinner" /> : <Unlock size={13} />}
                                  Directly Unlock
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleToggleSubjectFreeze(sub, 'freeze')}
                                  disabled={isBusy}
                                  style={{
                                    background: '#EF4444',
                                    color: '#fff',
                                    border: 'none',
                                    borderRadius: '6px',
                                    padding: '6px 12px',
                                    cursor: isBusy ? 'not-allowed' : 'pointer',
                                    opacity: isBusy ? 0.6 : 1,
                                    fontWeight: 600,
                                    fontSize: '0.8rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '5px'
                                  }}
                                >
                                  {isBusy ? <Loader size={13} className="spinner" /> : <Lock size={13} />}
                                  Directly Freeze
                                </button>
                              )}
                              {sub.session_id && (
                                <button
                                  onClick={() => handleViewAuditLog(sub.session_id, `${sub.subject_code} - ${sub.subject_name}`)}
                                  title="View Subject Audit Trail"
                                  style={{
                                    background: 'var(--surface-hover)',
                                    color: 'var(--text-secondary)',
                                    border: '1px solid var(--border-solid)',
                                    borderRadius: '6px',
                                    padding: '6px 8px',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '0.78rem'
                                  }}
                                >
                                  <History size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : activeTab === 'cycles' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Calendar size={20} color="var(--primary)" /> Academic Assessment Cycles
                </h3>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Institutional assessment cycle lifecycle management and exceptional custom reopenings.
                </span>
              </div>
              <button
                onClick={loadCycleData}
                disabled={cycleLoading || cycleActionLoading}
                style={{
                  background: 'var(--surface-hover)',
                  border: '1px solid var(--border-solid)',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: (cycleLoading || cycleActionLoading) ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  color: 'var(--text-primary)'
                }}
              >
                <RefreshCw size={14} className={cycleLoading ? 'spinner' : ''} /> Refresh
              </button>
            </div>

            {cycleActionMsg && (
              <div style={{
                padding: '12px 16px',
                borderRadius: '8px',
                marginBottom: '16px',
                fontSize: '0.88rem',
                background: cycleActionMsg.type === 'success' ? '#ECFDF5' : '#FEF2F2',
                color: cycleActionMsg.type === 'success' ? '#065F46' : '#991B1B',
                border: `1px solid ${cycleActionMsg.type === 'success' ? '#A7F3D0' : '#FCA5A5'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}>
                <span>{cycleActionMsg.text}</span>
                <button
                  onClick={() => setCycleActionMsg(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 'bold', color: 'inherit' }}
                >
                  ✕
                </button>
              </div>
            )}

            {cycleLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '40px', justifyContent: 'center' }}>
                <Loader size={20} className="spinner" /> Loading academic cycles...
              </div>
            ) : cycleError ? (
              <div style={{
                padding: '18px 20px',
                background: '#FEF2F2',
                border: '1px solid #FCA5A5',
                borderRadius: '8px',
                display: 'flex',
                gap: '12px',
                alignItems: 'flex-start'
              }}>
                <AlertCircle size={20} color="#DC2626" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <div style={{ fontWeight: 600, color: '#991B1B', fontSize: '0.95rem', marginBottom: '4px' }}>
                    Academic Cycle Configuration Unavailable
                  </div>
                  <div style={{ color: '#7F1D1D', fontSize: '0.85rem', lineHeight: '1.5' }}>
                    {cycleError}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                {/* ── ACADEMIC YEAR MANAGEMENT BAR ────────────────── */}
                <div style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border-solid)',
                  borderRadius: '10px',
                  padding: '16px 20px',
                  marginBottom: '20px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '14px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Calendar size={18} color="var(--primary)" /> Academic Year:
                    </div>
                    {academicYears.length > 0 ? (
                      <select
                        value={selectedAyId || ''}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val)) {
                            setSelectedAyId(val);
                            loadCycleData(val);
                          }
                        }}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-solid)',
                          background: 'var(--bg)',
                          color: 'var(--text-primary)',
                          fontWeight: 600,
                          fontSize: '0.88rem',
                          cursor: 'pointer'
                        }}
                      >
                        {academicYears.map(ay => (
                          <option key={ay.id} value={ay.id}>
                            {ay.code} {ay.isCurrent ? '★ (Current)' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                        {cycleData?.academicYear || 'Loading academic years...'}
                      </span>
                    )}

                    {/* Current vs Historical Badge */}
                    {cycleData?.isCurrent ? (
                      <span style={{
                        padding: '4px 10px',
                        borderRadius: '12px',
                        background: '#ECFDF5',
                        color: '#065F46',
                        border: '1px solid #A7F3D0',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        <CheckCircle2 size={13} /> CURRENT ACADEMIC YEAR
                      </span>
                    ) : (
                      <span style={{
                        padding: '4px 10px',
                        borderRadius: '12px',
                        background: '#FEF3C7',
                        color: '#92400E',
                        border: '1px solid #FCD34D',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        HISTORICAL / NON-CURRENT
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {!cycleData?.isCurrent && selectedAyId && (
                      <button
                        onClick={() => {
                          setSwitchOverrideReason('');
                          setSwitchAyModalOpen(true);
                        }}
                        disabled={cycleLoading || cycleActionLoading}
                        style={{
                          background: '#F59E0B',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '6px',
                          padding: '7px 14px',
                          fontSize: '0.82rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <Star size={14} /> Set as Current Academic Year
                      </button>
                    )}
                    <button
                      onClick={openAddAyModal}
                      disabled={cycleLoading || cycleActionLoading}
                      style={{
                        background: 'var(--primary)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '7px 14px',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <PlusCircle size={15} /> Add Academic Year
                    </button>
                  </div>
                </div>

                {/* Non-current warning notice if viewing older year */}
                {!cycleData?.isCurrent && cycleData?.academicYear && (
                  <div style={{
                    padding: '12px 16px',
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '8px',
                    marginBottom: '16px',
                    fontSize: '0.82rem',
                    color: 'var(--text-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}>
                    <History size={16} color="#64748B" />
                    <span>
                      Viewing Historical Academic Year (<strong>{cycleData.academicYear}</strong>). Associated marks sessions permanently retain their historical binding. Lifecycle changes should only be executed during authorized administrative reviews.
                    </span>
                  </div>
                )}

                {/* Configuration Notice if not fully active */}
                {!cycleData?.configured && (
                  <div style={{
                    padding: '14px 18px',
                    background: '#FFFBEB',
                    border: '1px solid #FCD34D',
                    borderRadius: '8px',
                    display: 'flex',
                    gap: '12px',
                    alignItems: 'flex-start',
                    marginBottom: '20px'
                  }}>
                    <AlertCircle size={18} color="#D97706" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div>
                      <div style={{ fontWeight: 600, color: '#92400E', fontSize: '0.9rem', marginBottom: '2px' }}>
                        Configuration Notice: {cycleData?.code || 'INACTIVE'}
                      </div>
                      <div style={{ color: '#78350F', fontSize: '0.84rem' }}>
                        {cycleData?.error || 'Academic cycle configuration is incomplete or inactive.'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Academic Period Overview */}
                {cycleData?.academicYear && (
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '16px',
                    marginBottom: '24px'
                  }}>
                    <div style={{
                      background: 'var(--bg)',
                      border: '1px solid var(--border-solid)',
                      borderRadius: '8px',
                      padding: '16px'
                    }}>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, marginBottom: '6px' }}>
                        Academic Year
                      </div>
                      <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                        {cycleData.academicYear}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#10B981', marginTop: '4px', fontWeight: 600 }}>
                        Current Active Academic Year
                      </div>
                    </div>

                    {(() => {
                      const activeCycles = Array.isArray(cycleData?.cycles)
                        ? cycleData.cycles.filter(c => {
                            if (c.status !== 'ACTIVE') return false;
                            const now = Date.now();
                            if (c.reopening_starts_at && new Date(c.reopening_starts_at).getTime() > now) return false;
                            if (c.reopening_expires_at && new Date(c.reopening_expires_at).getTime() <= now) return false;
                            return true;
                          })
                        : [];
                      const hasOddActive = activeCycles.some(c => (c.cycle_type || '').startsWith('ODD_'));
                      const hasEvenActive = activeCycles.some(c => (c.cycle_type || '').startsWith('EVEN_'));

                      const isConfigured = (cycleData?.configured !== undefined)
                        ? cycleData.configured
                        : (activeCycles.length > 0 && !(hasOddActive && hasEvenActive));

                      const semesterDisplay = cycleData?.semester || (
                        hasOddActive && hasEvenActive ? 'Ambiguous' :
                        hasOddActive ? 'ODD SEM' :
                        hasEvenActive ? 'EVEN SEM' :
                        (cycleData?.code === 'SEMESTER_UNRESOLVED' ? 'Unresolved' : 'Not Configured')
                      );

                      const assessmentCycleDisplay = cycleData?.assessmentCycle || (
                        activeCycles.length > 0 ? activeCycles.map(c => c.name).join(', ') : 'Pending Activation'
                      );

                      return (
                        <>
                          <div style={{
                            background: 'var(--bg)',
                            border: '1px solid var(--border-solid)',
                            borderRadius: '8px',
                            padding: '16px'
                          }}>
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, marginBottom: '6px' }}>
                              Active Semester
                            </div>
                            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: isConfigured ? 'var(--text-primary)' : '#D97706' }}>
                              {semesterDisplay}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                              {isConfigured ? 'Active Semester Window' : (hasOddActive && hasEvenActive ? 'Conflicting Active Cycles' : 'No Active Semester Cycle')}
                            </div>
                          </div>

                          <div style={{
                            background: 'var(--bg)',
                            border: '1px solid var(--border-solid)',
                            borderRadius: '8px',
                            padding: '16px'
                          }}>
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, marginBottom: '6px' }}>
                              Assessment Cycle
                            </div>
                            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                              {assessmentCycleDisplay}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                              {activeCycles.length > 0 ? 'Current Assessment Period' : 'No Active Cycle'}
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}

                {/* Display Configured Cycles for ODD and EVEN Semesters */}
                {Array.isArray(cycleData?.cycles) && cycleData.cycles.length > 0 ? (
                  <>
                    {/* ODD SEMESTER SECTION */}
                    {cycleData.cycles.some(c => c.cycle_type.startsWith('ODD_')) && (
                      <div style={{ marginBottom: '24px' }}>
                        <h4 style={{ margin: '0 0 12px', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ padding: '2px 8px', borderRadius: '4px', background: 'rgba(99, 102, 241, 0.1)', color: '#4F46E5', fontSize: '0.78rem' }}>ODD SEM</span>
                          ODD Semester Assessment Cycles
                        </h4>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '14px' }}>
                          {cycleData.cycles.filter(c => c.cycle_type.startsWith('ODD_')).map(renderCycleCard)}
                        </div>
                      </div>
                    )}

                    {/* EVEN SEMESTER SECTION */}
                    {cycleData.cycles.some(c => c.cycle_type.startsWith('EVEN_')) && (
                      <div style={{ marginBottom: '24px' }}>
                        <h4 style={{ margin: '0 0 12px', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ padding: '2px 8px', borderRadius: '4px', background: 'rgba(16, 185, 129, 0.1)', color: '#059669', fontSize: '0.78rem' }}>EVEN SEM</span>
                          EVEN Semester Assessment Cycles
                        </h4>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '14px' }}>
                          {cycleData.cycles.filter(c => c.cycle_type.startsWith('EVEN_')).map(renderCycleCard)}
                        </div>
                      </div>
                    )}

                    {/* Exceptional Reopening Audit Trail */}
                    {Array.isArray(cycleData?.reopeningEvents) && cycleData.reopeningEvents.length > 0 && (
                      <div style={{ marginTop: '28px', marginBottom: '24px' }}>
                        <h4 style={{ margin: '0 0 12px', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <History size={16} /> Exceptional Reopening Audit Trail ({cycleData.reopeningEvents.length})
                        </h4>
                        <div style={{ overflowX: 'auto', background: 'var(--bg)', borderRadius: '8px', border: '1px solid var(--border-solid)' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                            <thead>
                              <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-solid)', background: 'var(--surface)' }}>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Cycle</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Previous Status</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Reopened At</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Expires At</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Authorized By</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Reason</th>
                              </tr>
                            </thead>
                            <tbody>
                              {cycleData.reopeningEvents.map(event => {
                                const isExpired = new Date(event.expires_at).getTime() < Date.now();
                                return (
                                  <tr key={event.id} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                                    <td style={{ padding: '10px 12px', fontWeight: 600 }}>{event.cycle_name || `Cycle #${event.cycle_id}`}</td>
                                    <td style={{ padding: '10px 12px' }}>
                                      <span style={{ padding: '2px 6px', borderRadius: '4px', background: '#F3E8FF', color: '#6B21A8', fontWeight: 600, fontSize: '0.74rem' }}>
                                        {event.previous_status}
                                      </span>
                                    </td>
                                    <td style={{ padding: '10px 12px', color: 'var(--text-secondary)' }}>
                                      {new Date(event.reopened_at).toLocaleString('en-IN')}
                                    </td>
                                    <td style={{ padding: '10px 12px', color: isExpired ? '#DC2626' : '#059669', fontWeight: 600 }}>
                                      {new Date(event.expires_at).toLocaleString('en-IN')}
                                    </td>
                                    <td style={{ padding: '10px 12px' }}>
                                      {event.admin_name || (event.admin_id ? `Admin #${event.admin_id}` : (event.reopened_by ? `Admin #${event.reopened_by}` : 'Administrator'))}
                                    </td>
                                    <td style={{ padding: '10px 12px', color: 'var(--text-primary)', maxWidth: '300px' }}>{event.reason}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Exceptional Sequence Overrides Audit Trail */}
                    {Array.isArray(cycleData?.sequenceOverrides) && cycleData.sequenceOverrides.length > 0 && (
                      <div style={{ marginTop: '28px', marginBottom: '24px' }}>
                        <h4 style={{ margin: '0 0 12px', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <Shield size={16} color="#DC2626" /> Exceptional Sequence Overrides Audit Trail ({cycleData.sequenceOverrides.length})
                        </h4>
                        <div style={{ overflowX: 'auto', background: 'var(--bg)', borderRadius: '8px', border: '1px solid var(--border-solid)' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                            <thead>
                              <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-solid)', background: 'var(--surface)' }}>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Cycle</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Action</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Unmet Prerequisite</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Authorized By</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Date &amp; Time</th>
                                <th style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>Reason</th>
                              </tr>
                            </thead>
                            <tbody>
                              {cycleData.sequenceOverrides.map(ovr => (
                                <tr key={ovr.id} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                                  <td style={{ padding: '10px 12px', fontWeight: 600 }}>{ovr.cycleName || `Cycle #${ovr.cycleId}`}</td>
                                  <td style={{ padding: '10px 12px' }}>
                                    <span style={{ padding: '2px 6px', borderRadius: '4px', background: '#FEF2F2', color: '#991B1B', fontWeight: 700, fontSize: '0.74rem', border: '1px solid #FCA5A5' }}>
                                      OVERRIDE: {ovr.targetStatus || 'ACTIVE'}
                                    </span>
                                  </td>
                                  <td style={{ padding: '10px 12px', maxWidth: '240px', color: '#B45309' }}>
                                    {ovr.unmetPrerequisite || '-'}
                                  </td>
                                  <td style={{ padding: '10px 12px' }}>
                                    {ovr.adminName || (ovr.adminId ? `Admin #${ovr.adminId}` : 'Administrator')}
                                  </td>
                                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                                    {ovr.createdAt || ovr.timestamp ? new Date(ovr.createdAt || ovr.timestamp).toLocaleString('en-IN') : '-'}
                                  </td>
                                  <td style={{ padding: '10px 12px', maxWidth: '280px', fontStyle: 'italic' }}>
                                    "{ovr.reason}"
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{
                    padding: '36px 20px',
                    textAlign: 'center',
                    background: 'var(--bg)',
                    borderRadius: '8px',
                    border: '1px dashed var(--border-solid)',
                    marginBottom: '20px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '12px'
                  }}>
                    <Calendar size={32} color="var(--text-muted)" />
                    <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.95rem' }}>
                      No assessment cycles found for Academic Year '{cycleData?.academicYear || 'Selected'}'.
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', maxWidth: '420px' }}>
                      Generate the standard 4 institutional cycles (ODD IA1, ODD IA2, EVEN IA1, EVEN IA2) to enable assessment scheduling and marks entry.
                    </div>
                    <button
                      onClick={handleGenerateCyclesForSelectedAy}
                      disabled={cycleLoading || cycleActionLoading}
                      style={{
                        background: 'var(--primary)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '8px 18px',
                        fontSize: '0.85rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        marginTop: '4px'
                      }}
                    >
                      <PlusCircle size={15} /> Generate Four Assessment Cycles
                    </button>
                  </div>
                )}

                {/* Institutional Lifecycle Notice */}
                <div style={{
                  padding: '14px 16px',
                  background: 'var(--bg)',
                  border: '1px solid var(--border-solid)',
                  borderRadius: '8px',
                  display: 'flex',
                  gap: '12px',
                  alignItems: 'flex-start'
                }}>
                  <AlertCircle size={20} color="var(--primary)" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong style={{ color: 'var(--text-primary)' }}>Institutional Assessment Lifecycle:</strong> Assessment cycle transitions (Activate, Complete, Lock) are strictly validated server-side. Exceptional cycle reopenings require administrative confirmation, custom schedule specification, minimum 15-character justification, and are recorded to an immutable audit trail.
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.1rem' }}>.env Configuration</h3>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Carefully modify the environment variables below. Saving invalid configurations may crash the server.</span>
              </div>
              <button 
                onClick={handleSaveEnv}
                disabled={envSaving || envLoading}
                style={{ background: '#10B981', color: '#fff', border: 'none', borderRadius: '8px', padding: '10px 18px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}
              >
                {envSaving ? <Loader size={16} className="spinner" /> : <Save size={16} />} 
                {envSaving ? 'Saving & Restarting...' : 'Save Configuration'}
              </button>
            </div>

            {envLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '20px' }}>
                <Loader size={20} className="spinner" /> Loading environment variables...
              </div>
            ) : (
              <textarea
                value={envContent}
                onChange={(e) => setEnvContent(e.target.value)}
                spellCheck={false}
                style={{
                  width: '100%',
                  height: '400px',
                  fontFamily: 'monospace',
                  padding: '16px',
                  borderRadius: '8px',
                  background: 'var(--bg)',
                  border: '1px solid var(--border-solid)',
                  color: 'var(--text-primary)',
                  fontSize: '0.9rem',
                  lineHeight: '1.5',
                  resize: 'vertical'
                }}
              />
            )}
            
            <div style={{ marginTop: '16px', padding: '12px', background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '8px', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <AlertCircle size={20} color="#DC2626" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ color: '#991B1B', fontSize: '0.85rem' }}>
                <strong>Caution:</strong> When you click Save, the system will instantly reconnect to the database using these exact settings. If you enter an incorrect password or database name, the website will lose its connection until you fix it.
              </div>
            </div>
          </>
        )}
      </div>

      {/* Audit Trail Modal */}
      {auditModalOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: '12px',
            border: '1px solid var(--border-solid)',
            boxShadow: 'var(--shadow-lg)',
            width: '100%',
            maxWidth: '700px',
            maxHeight: '80vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-solid)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <History size={18} color="var(--primary)" /> Audit Trail: {auditSubjectTitle}
                </h3>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Recorded state transitions and marks modifications in marks_audit_logs
                </span>
              </div>
              <button
                onClick={() => setAuditModalOpen(false)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '4px',
                  borderRadius: '4px',
                  color: 'var(--text-secondary)'
                }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '20px', overflowY: 'auto', flex: 1 }}>
              {auditLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '20px', justifyContent: 'center' }}>
                  <Loader size={20} className="spinner" /> Loading audit history...
                </div>
              ) : auditLogs.length === 0 ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                  No audit log entries recorded for this session yet.
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-solid)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '8px 6px' }}>Timestamp</th>
                      <th style={{ padding: '8px 6px' }}>Action</th>
                      <th style={{ padding: '8px 6px' }}>Field</th>
                      <th style={{ padding: '8px 6px' }}>Transition</th>
                      <th style={{ padding: '8px 6px' }}>Actor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.map((log) => (
                      <tr key={log.id} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                        <td style={{ padding: '8px 6px', color: 'var(--text-secondary)' }}>
                          {log.created_at ? new Date(log.created_at).toLocaleString() : '-'}
                        </td>
                        <td style={{ padding: '8px 6px' }}>
                          <span style={{
                            background: log.action_type?.includes('FREEZE') ? '#FEE2E2' : '#ECFDF5',
                            color: log.action_type?.includes('FREEZE') ? '#DC2626' : '#059669',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            fontWeight: 700,
                            fontSize: '0.74rem'
                          }}>
                            {log.action_type || 'CHANGE'}
                          </span>
                        </td>
                        <td style={{ padding: '8px 6px', fontWeight: 600 }}>{log.field_name || '-'}</td>
                        <td style={{ padding: '8px 6px' }}>
                          <span style={{ textDecoration: 'line-through', opacity: 0.6, marginRight: '4px' }}>
                            {log.old_value || 'None'}
                          </span>
                          &rarr;
                          <span style={{ fontWeight: 700, marginLeft: '4px' }}>
                            {log.new_value || 'None'}
                          </span>
                        </td>
                        <td style={{ padding: '8px 6px' }}>
                          <div style={{ fontWeight: 600 }}>{log.user_name || log.user_id || 'Admin'}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border-solid)', textAlign: 'right' }}>
              <button
                onClick={() => setAuditModalOpen(false)}
                style={{
                  background: 'var(--surface-hover)',
                  border: '1px solid var(--border-solid)',
                  color: 'var(--text-primary)',
                  padding: '6px 16px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.85rem'
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exceptional Reopening Modal */}
      {reopenModalCycle && (() => {
        const durationInfo = getReopenDurationInfo();
        const isDurationValid = Boolean(durationInfo && durationInfo.isValid);

        return (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px'
          }}>
            <div style={{
              background: 'var(--surface)',
              borderRadius: '12px',
              border: '1px solid var(--border-solid)',
              width: '100%',
              maxWidth: '560px',
              boxShadow: 'var(--shadow-lg)',
              overflow: 'hidden'
            }}>
              <div style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-solid)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    Exceptional Academic Cycle Reopening
                  </h3>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    {reopenModalCycle.name} ({reopenModalCycle.cycle_type})
                  </div>
                </div>
                <button
                  onClick={closeReopenModal}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'var(--text-secondary)' }}
                >
                  <X size={20} />
                </button>
              </div>

              <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '75vh', overflowY: 'auto' }}>
                <div style={{
                  padding: '12px 14px',
                  background: '#FFFBEB',
                  border: '1px solid #FCD34D',
                  borderRadius: '8px',
                  fontSize: '0.83rem',
                  color: '#92400E',
                  lineHeight: 1.5
                }}>
                  <strong>Warning:</strong> Reopening grants an institutional modification window for completed or locked cycles. All subsequent marks edits will be audited. The cycle will strictly re-lock on expiry unless completed or locked manually.
                </div>

                {/* Schedule Pickers: Start & Expiry */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                  <div style={{ background: 'var(--bg)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border-solid)' }}>
                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '8px' }}>
                      Reopening Start Schedule
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Date:</span>
                        <input
                          type="date"
                          value={reopenStartDate}
                          onChange={e => setReopenStartDate(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '6px 8px',
                            borderRadius: '5px',
                            border: '1px solid var(--border-solid)',
                            background: 'var(--surface)',
                            color: 'var(--text-primary)',
                            fontSize: '0.82rem',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                      <div>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Time:</span>
                        <input
                          type="time"
                          value={reopenStartTime}
                          onChange={e => setReopenStartTime(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '6px 8px',
                            borderRadius: '5px',
                            border: '1px solid var(--border-solid)',
                            background: 'var(--surface)',
                            color: 'var(--text-primary)',
                            fontSize: '0.82rem',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div style={{ background: 'var(--bg)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border-solid)' }}>
                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '8px' }}>
                      Reopening Expiry Schedule
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Date:</span>
                        <input
                          type="date"
                          value={reopenEndDate}
                          onChange={e => setReopenEndDate(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '6px 8px',
                            borderRadius: '5px',
                            border: '1px solid var(--border-solid)',
                            background: 'var(--surface)',
                            color: 'var(--text-primary)',
                            fontSize: '0.82rem',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                      <div>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Time:</span>
                        <input
                          type="time"
                          value={reopenEndTime}
                          onChange={e => setReopenEndTime(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '6px 8px',
                            borderRadius: '5px',
                            border: '1px solid var(--border-solid)',
                            background: 'var(--surface)',
                            color: 'var(--text-primary)',
                            fontSize: '0.82rem',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Duration / Validation Message */}
                {durationInfo && (
                  <div style={{
                    padding: '8px 12px',
                    borderRadius: '6px',
                    fontSize: '0.8rem',
                    background: durationInfo.isValid ? '#EFF6FF' : '#FEE2E2',
                    border: `1px solid ${durationInfo.isValid ? '#93C5FD' : '#FCA5A5'}`,
                    color: durationInfo.isValid ? '#1E40AF' : '#991B1B',
                    lineHeight: 1.4
                  }}>
                    {durationInfo.isValid ? (
                      <div>
                        <strong>Authorized Duration:</strong> {durationInfo.durationStr} ({durationInfo.totalHours} hrs)
                        <div style={{ fontSize: '0.74rem', color: '#3B82F6', marginTop: '2px' }}>
                          Window: {durationInfo.start.toLocaleString('en-IN')} → {durationInfo.end.toLocaleString('en-IN')}
                        </div>
                      </div>
                    ) : (
                      <div>⚠️ {durationInfo.error}</div>
                    )}
                  </div>
                )}

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px', color: 'var(--text-primary)' }}>
                    Mandatory Justification (minimum 15 characters):
                  </label>
                  <textarea
                    value={reopenReason}
                    onChange={e => setReopenReason(e.target.value)}
                    placeholder="Provide explicit administrative justification for reopening this cycle..."
                    rows={3}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-solid)',
                      background: 'var(--bg)',
                      color: 'var(--text-primary)',
                      fontSize: '0.88rem',
                      boxSizing: 'border-box',
                      outline: 'none',
                      resize: 'vertical'
                    }}
                  />
                  <div style={{
                    fontSize: '0.75rem',
                    marginTop: '4px',
                    color: reopenReason.trim().length >= 15 ? '#10B981' : '#DC2626',
                    textAlign: 'right'
                  }}>
                    {reopenReason.trim().length} / 15 characters minimum
                  </div>
                </div>

                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  fontSize: '0.85rem',
                  color: 'var(--text-primary)',
                  cursor: 'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={reopenConfirm}
                    onChange={e => setReopenConfirm(e.target.checked)}
                    style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <span>I confirm the requirement for exceptional institutional cycle reopening with the specified schedule.</span>
                </label>
              </div>

              <div style={{
                padding: '14px 20px',
                borderTop: '1px solid var(--border-solid)',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '10px'
              }}>
                <button
                  onClick={closeReopenModal}
                  disabled={reopenSubmitting}
                  style={{
                    background: 'var(--surface-hover)',
                    border: '1px solid var(--border-solid)',
                    color: 'var(--text-primary)',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    cursor: reopenSubmitting ? 'not-allowed' : 'pointer',
                    fontWeight: 600,
                    fontSize: '0.85rem'
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleReopenSubmit}
                  disabled={reopenSubmitting || !isDurationValid || reopenReason.trim().length < 15 || !reopenConfirm}
                  style={{
                    background: (isDurationValid && reopenReason.trim().length >= 15 && reopenConfirm && !reopenSubmitting) ? '#4F46E5' : 'var(--text-muted)',
                    color: '#fff',
                    border: 'none',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    cursor: (isDurationValid && reopenReason.trim().length >= 15 && reopenConfirm && !reopenSubmitting) ? 'pointer' : 'not-allowed',
                    fontWeight: 600,
                    fontSize: '0.85rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  {reopenSubmitting ? <Loader size={14} className="spinner" /> : <Lock size={14} />}
                  Confirm & Reopen Cycle
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── ADD ACADEMIC YEAR MODAL ───────────────────────── */}
      {ayModalOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: '12px',
            border: '1px solid var(--border-solid)',
            width: '100%',
            maxWidth: '560px',
            boxShadow: 'var(--shadow-lg)',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-solid)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Calendar size={18} color="var(--primary)" /> Add Academic Year
                </h3>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Create a new academic session and optionally generate the four assessment cycles.
                </div>
              </div>
              <button
                onClick={() => setAyModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'var(--text-secondary)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '75vh', overflowY: 'auto' }}>
              {/* Year Configuration Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                    Start Year (e.g. 2027)
                  </label>
                  <input
                    type="number"
                    min="2020"
                    max="2100"
                    value={ayStartYear}
                    onChange={(e) => {
                      const y = parseInt(e.target.value, 10);
                      setAyStartYear(y);
                    }}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-solid)',
                      background: 'var(--bg)',
                      color: 'var(--text-primary)',
                      fontSize: '0.9rem',
                      fontWeight: 600
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                    End Year (Auto: Start + 1)
                  </label>
                  <input
                    type="number"
                    disabled
                    value={!isNaN(ayStartYear) ? ayStartYear + 1 : ''}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-solid)',
                      background: 'var(--surface-hover)',
                      color: 'var(--text-muted)',
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      cursor: 'not-allowed'
                    }}
                  />
                </div>
              </div>

              {/* Generated Label Preview */}
              <div style={{
                padding: '12px 14px',
                background: 'var(--bg)',
                borderRadius: '8px',
                border: '1px solid var(--border-solid)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}>
                <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Generated Academic Year Label:</span>
                <span style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--primary)' }}>
                  {!isNaN(ayStartYear) ? `${ayStartYear}–${ayStartYear + 1}` : '—'}
                </span>
              </div>

              {/* Generate Four Cycles Checkbox & Review */}
              <div style={{
                padding: '14px',
                borderRadius: '8px',
                background: 'var(--bg)',
                border: '1px solid var(--border-solid)'
              }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={ayGenerateCycles}
                    onChange={(e) => setAyGenerateCycles(e.target.checked)}
                    style={{ width: '16px', height: '16px', accentColor: 'var(--primary)', cursor: 'pointer' }}
                  />
                  <span>Generate Four Assessment Cycles</span>
                </label>

                {ayGenerateCycles && (
                  <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
                      Cycles Review (Initial Status: PLANNED):
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.82rem' }}>
                      <div style={{ padding: '6px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border-solid)' }}>
                        <strong>ODD IA1</strong> (ODD_INTERNAL_1)
                      </div>
                      <div style={{ padding: '6px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border-solid)' }}>
                        <strong>ODD IA2</strong> (ODD_INTERNAL_2)
                      </div>
                      <div style={{ padding: '6px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border-solid)' }}>
                        <strong>EVEN IA1</strong> (EVEN_INTERNAL_1)
                      </div>
                      <div style={{ padding: '6px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border-solid)' }}>
                        <strong>EVEN IA2</strong> (EVEN_INTERNAL_2)
                      </div>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                      ℹ️ Newly generated cycles are created in PLANNED status. They are not activated automatically.
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div style={{
              padding: '16px 20px',
              borderTop: '1px solid var(--border-solid)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px'
            }}>
              <button
                onClick={() => setAyModalOpen(false)}
                disabled={aySubmitting}
                style={{
                  background: 'var(--surface-hover)',
                  border: '1px solid var(--border-solid)',
                  color: 'var(--text-primary)',
                  padding: '8px 16px',
                  borderRadius: '6px',
                  cursor: aySubmitting ? 'not-allowed' : 'pointer',
                  fontWeight: 600,
                  fontSize: '0.85rem'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleCreateAySubmit}
                disabled={aySubmitting || isNaN(ayStartYear)}
                style={{
                  background: 'var(--primary)',
                  color: '#fff',
                  border: 'none',
                  padding: '8px 18px',
                  borderRadius: '6px',
                  cursor: aySubmitting ? 'not-allowed' : 'pointer',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {aySubmitting ? <Loader size={14} className="spinner" /> : <PlusCircle size={14} />}
                Confirm & Create Academic Year
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SET CURRENT ACADEMIC YEAR MODAL ────────────────── */}
      {switchAyModalOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: '12px',
            border: '1px solid var(--border-solid)',
            width: '100%',
            maxWidth: '520px',
            boxShadow: 'var(--shadow-lg)',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-solid)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Star size={18} color="#F59E0B" /> Designate Current Academic Year
                </h3>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Target: {academicYears.find(y => y.id === selectedAyId)?.code}
                </div>
              </div>
              <button
                onClick={() => setSwitchAyModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'var(--text-secondary)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {(() => {
                const currentYear = academicYears.find(y => y.isCurrent);
                const hasActive = currentYear && Number(currentYear.activeCycleCount) > 0;
                return hasActive ? (
                  <div style={{
                    padding: '14px 16px',
                    borderRadius: '8px',
                    background: '#FEF2F2',
                    border: '1px solid #FCA5A5',
                    color: '#991B1B',
                    fontSize: '0.85rem'
                  }}>
                    <div style={{ fontWeight: 700, marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <AlertCircle size={16} color="#DC2626" /> Active Cycle Warning
                    </div>
                    <div>
                      Currently active Academic Year <strong>{currentYear?.code}</strong> contains active assessment cycles.
                      Academic years must not be switched while a cycle is active.
                    </div>
                    <div style={{ marginTop: '8px', fontWeight: 600 }}>
                      To proceed, provide an exceptional administrative override justification (min 15 characters):
                    </div>
                    <textarea
                      rows={3}
                      value={switchOverrideReason}
                      onChange={(e) => setSwitchOverrideReason(e.target.value)}
                      placeholder="Enter mandatory justification for exceptional academic year switch..."
                      style={{
                        width: '100%',
                        marginTop: '8px',
                        padding: '8px',
                        borderRadius: '6px',
                        border: '1px solid #FCA5A5',
                        background: '#fff',
                        fontSize: '0.82rem',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                ) : (
                  <div style={{
                    padding: '14px 16px',
                    borderRadius: '8px',
                    background: '#ECFDF5',
                    border: '1px solid #A7F3D0',
                    color: '#065F46',
                    fontSize: '0.85rem'
                  }}>
                    <div style={{ fontWeight: 700, marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CheckCircle2 size={16} color="#059669" /> Safe Academic Year Transition
                    </div>
                    <div>
                      No cycles in the current academic year are active.
                      Switching to <strong>{academicYears.find(y => y.id === selectedAyId)?.code}</strong> will designate it as the active academic year for student attendance, promotions, and marks entry.
                    </div>
                    <div style={{ marginTop: '6px', fontSize: '0.78rem', color: '#047857' }}>
                      ℹ️ Existing marks sessions and historical years remain permanently preserved. No cycles will be automatically activated.
                    </div>
                  </div>
                );
              })()}
            </div>

            <div style={{
              padding: '16px 20px',
              borderTop: '1px solid var(--border-solid)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px'
            }}>
              <button
                onClick={() => setSwitchAyModalOpen(false)}
                disabled={switchSubmitting}
                style={{
                  background: 'var(--surface-hover)',
                  border: '1px solid var(--border-solid)',
                  color: 'var(--text-primary)',
                  padding: '8px 16px',
                  borderRadius: '6px',
                  cursor: switchSubmitting ? 'not-allowed' : 'pointer',
                  fontWeight: 600,
                  fontSize: '0.85rem'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSwitchCurrentAySubmit}
                disabled={switchSubmitting}
                style={{
                  background: '#F59E0B',
                  color: '#fff',
                  border: 'none',
                  padding: '8px 18px',
                  borderRadius: '6px',
                  cursor: switchSubmitting ? 'not-allowed' : 'pointer',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {switchSubmitting ? <Loader size={14} className="spinner" /> : <Star size={14} />}
                Confirm Designation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── EXCEPTIONAL SEQUENCE OVERRIDE MODAL (ADMIN ONLY) ────────── */}
      {overrideModalCycle && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1100,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: '12px',
            border: '2px solid #FCA5A5',
            width: '100%',
            maxWidth: '560px',
            boxShadow: 'var(--shadow-lg)',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-solid)',
              background: '#FEF2F2',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#991B1B', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Shield size={18} color="#DC2626" /> Admin-Only Exceptional Sequence Override
                </h3>
                <div style={{ fontSize: '0.8rem', color: '#7F1D1D', marginTop: '2px' }}>
                  Institutional Progression Restriction Exemption
                </div>
              </div>
              <button
                onClick={() => setOverrideModalCycle(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: '#991B1B' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '75vh', overflowY: 'auto' }}>
              {/* Target Cycle Information */}
              <div style={{ padding: '10px 14px', background: 'var(--bg)', borderRadius: '8px', border: '1px solid var(--border-solid)', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', fontSize: '0.84rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>Target Cycle:</span>
                <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{overrideModalCycle.name}</span>
                <span style={{ color: 'var(--text-muted)' }}>Cycle Type:</span>
                <span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{overrideModalCycle.cycle_type}</span>
                <span style={{ color: 'var(--text-muted)' }}>Academic Year:</span>
                <span style={{ fontWeight: 600 }}>{cycleData?.academicYear || 'Current'}</span>
              </div>

              {/* Unmet Prerequisite Display */}
              <div style={{
                background: '#FEF2F2',
                border: '1px solid #FCA5A5',
                borderRadius: '8px',
                padding: '12px 14px',
                color: '#991B1B',
                fontSize: '0.84rem'
              }}>
                <div style={{ fontWeight: 700, marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertCircle size={16} color="#DC2626" /> Unmet Sequence Prerequisite
                </div>
                <div style={{ lineHeight: '1.45' }}>
                  {overrideUnmetPrereq}
                </div>
              </div>

              {/* Strict Isolation Notice */}
              <div style={{
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                borderRadius: '8px',
                padding: '12px 14px',
                fontSize: '0.8rem',
                color: 'var(--text-secondary)',
                lineHeight: '1.45'
              }}>
                <strong style={{ color: 'var(--text-primary)' }}>Strict Data Protection Notice:</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                  <li>This exception applies strictly to <strong>{overrideModalCycle.name}</strong>.</li>
                  <li>Prerequisite cycles remain completely untouched (they will not be automatically completed or modified).</li>
                  <li>Subsequent cycles and academic years will continue enforcing normal progression rules.</li>
                  <li>An immutable audit log will record your identity, timestamp, and reason.</li>
                </ul>
              </div>

              {/* Confirmation Checkbox */}
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                <input
                  type="checkbox"
                  checked={overrideConfirm}
                  onChange={(e) => setOverrideConfirm(e.target.checked)}
                  style={{ marginTop: '2px', accentColor: '#DC2626', width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <span>I confirm this administrative sequence override under authorized institutional justification.</span>
              </label>

              {/* Mandatory Justification Textarea */}
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>
                  Mandatory Administrative Justification (min 15 characters):
                </label>
                <textarea
                  rows={3}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="State the institutional justification for overriding this sequence restriction..."
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-solid)',
                    background: 'var(--bg)',
                    color: 'var(--text-primary)',
                    fontSize: '0.84rem'
                  }}
                />
                <div style={{
                  fontSize: '0.75rem',
                  color: overrideReason.trim().length >= 15 ? '#059669' : '#DC2626',
                  marginTop: '4px',
                  fontWeight: 600
                }}>
                  {overrideReason.trim().length} / 15 characters minimum
                </div>
              </div>
            </div>

            <div style={{
              padding: '16px 20px',
              borderTop: '1px solid var(--border-solid)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px'
            }}>
              <button
                onClick={() => setOverrideModalCycle(null)}
                disabled={overrideSubmitting}
                style={{
                  background: 'var(--surface-hover)',
                  border: '1px solid var(--border-solid)',
                  color: 'var(--text-primary)',
                  padding: '8px 16px',
                  borderRadius: '6px',
                  cursor: overrideSubmitting ? 'not-allowed' : 'pointer',
                  fontWeight: 600,
                  fontSize: '0.85rem'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleOverrideSubmit}
                disabled={overrideSubmitting || !overrideConfirm || overrideReason.trim().length < 15}
                style={{
                  background: (overrideConfirm && overrideReason.trim().length >= 15) ? '#DC2626' : '#9CA3AF',
                  color: '#fff',
                  border: 'none',
                  padding: '8px 18px',
                  borderRadius: '6px',
                  cursor: (overrideConfirm && overrideReason.trim().length >= 15 && !overrideSubmitting) ? 'pointer' : 'not-allowed',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {overrideSubmitting ? <Loader size={14} className="spinner" /> : <Shield size={14} />}
                Confirm Exceptional Override
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
