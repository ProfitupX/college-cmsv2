import { useState, useEffect, useMemo } from 'react';
import {
  CheckSquare, Square, Save, RefreshCw, AlertCircle, CheckCircle2, Clock, BookOpen
} from 'lucide-react';
import { resultAnalysisAPI } from '../../services/api';

export default function HodSubjectSelectionCard() {
  const [loading, setLoading] = useState(true);
  const [savingClassId, setSavingClassId] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [data, setData] = useState(null);

  const [academicYear, setAcademicYear] = useState('all');
  const [regulation, setRegulation] = useState('all');
  const [programme, setProgramme] = useState('ALL');
  const [yearLabel, setYearLabel] = useState('ALL');
  const [semester, setSemester] = useState('all');
  const [selectedClassId, setSelectedClassId] = useState('all');

  // Local draft map: { [classId]: Set<subjectId> }
  const [draftSelections, setDraftSelections] = useState({});

  const loadSelection = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await resultAnalysisAPI.getHodSelection();
      setData(res);
      const initial = {};
      (res?.classes || []).forEach(c => {
        initial[c.classId] = new Set((c.selectedSubjectIds || []).map(String));
      });
      setDraftSelections(initial);
    } catch (err) {
      setError(err?.message || 'Failed to load HOD result analysis subject selection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSelection();
  }, []);

  const filteredClasses = useMemo(() => {
    return (data?.classes || []).filter(c => {
      if (academicYear !== 'all' && c.academicYear !== academicYear) return false;
      if (regulation !== 'all' && c.regulation !== regulation) return false;
      if (programme !== 'ALL' && c.programmeGroup !== programme && c.programme !== programme) return false;
      if (yearLabel !== 'ALL' && c.yearLabel !== yearLabel) return false;
      if (semester !== 'all' && String(c.semester) !== String(semester)) return false;
      if (selectedClassId !== 'all' && c.classId !== selectedClassId) return false;
      return true;
    });
  }, [data, academicYear, regulation, programme, yearLabel, semester, selectedClassId]);

  const toggleSubject = (classId, subjectId) => {
    setDraftSelections(prev => {
      const nextSet = new Set(prev[classId] || []);
      const sid = String(subjectId);
      if (nextSet.has(sid)) nextSet.delete(sid);
      else nextSet.add(sid);
      return { ...prev, [classId]: nextSet };
    });
  };

  const setAllForClass = (classObj, selectAll) => {
    setDraftSelections(prev => ({
      ...prev,
      [classObj.classId]: selectAll
        ? new Set((classObj.eligibleSubjects || []).map(s => String(s.id)))
        : new Set()
    }));
  };

  const handleSaveClass = async (classObj) => {
    setSavingClassId(classObj.classId);
    setFeedback(null);
    setError('');
    try {
      const selectedIds = Array.from(draftSelections[classObj.classId] || []);
      const res = await resultAnalysisAPI.saveHodSelection({
        classId: classObj.classId,
        academicYear: classObj.academicYear,
        semester: classObj.semester,
        selectedSubjectIds: selectedIds
      });
      setFeedback({
        type: 'success',
        text: `Saved ${res.selectedSubjectCount} subject(s) for ${classObj.className} (applies to both IA1 & IA2).`
      });
      await loadSelection();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.message || `Failed to save selection for ${classObj.className}.`
      });
    } finally {
      setSavingClassId(null);
    }
  };

  const filters = data?.availableFilters || {};
  const pendingCount = (data?.classes || []).filter(c => c.selectionStatus === 'SELECTION_PENDING').length;
  const configuredCount = (data?.classes || []).filter(c => c.selectionStatus === 'CONFIGURED').length;

  return (
    <div style={{
      background: 'var(--surface-card, #fff)',
      border: '1px solid var(--border-color, #e2e8f0)',
      borderRadius: '14px',
      padding: '20px',
      marginTop: '20px',
      boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary, #0f172a)' }}>
            <BookOpen size={20} color="#2563eb" />
            <span>IA1 &amp; IA2 Result Analysis — HOD Subject Selection</span>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: 'var(--text-secondary, #475569)' }}>
            Select eligible Theory &amp; Theory-cum-Lab subjects per class for Principal IA1 &amp; IA2 analysis.
            Lab-only, Skill Development, Naan Mudhalvan, and non-theory activities are excluded.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{
            padding: '4px 10px', borderRadius: '999px', fontSize: '0.78rem', fontWeight: 700,
            background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0'
          }}>
            Configured: {configuredCount}
          </span>
          <span style={{
            padding: '4px 10px', borderRadius: '999px', fontSize: '0.78rem', fontWeight: 700,
            background: pendingCount > 0 ? '#fffbeb' : '#f1f5f9',
            color: pendingCount > 0 ? '#b45309' : '#475569',
            border: `1px solid ${pendingCount > 0 ? '#fde68a' : '#cbd5e1'}`
          }}>
            Selection Pending: {pendingCount}
          </span>
          <button
            type="button"
            onClick={loadSelection}
            disabled={loading}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1',
              background: '#fff', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer'
            }}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
        <select value={academicYear} onChange={e => setAcademicYear(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}>
          <option value="all">All Academic Years</option>
          {(filters.academicYears || []).map(ay => <option key={ay} value={ay}>{ay}</option>)}
        </select>

        <select value={regulation} onChange={e => setRegulation(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}>
          <option value="all">All Regulations</option>
          {(filters.regulations || []).map(r => <option key={r} value={r}>Regulation {r}</option>)}
        </select>

        <select value={programme} onChange={e => setProgramme(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}>
          <option value="ALL">All Programmes</option>
          {(filters.programmes || []).map(p => <option key={p} value={p}>{p}</option>)}
        </select>

        <select value={yearLabel} onChange={e => setYearLabel(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}>
          <option value="ALL">All Years</option>
          {(filters.years || []).map(y => <option key={y} value={y}>Year {y}</option>)}
        </select>

        <select value={semester} onChange={e => setSemester(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}>
          <option value="all">All Semesters</option>
          {(filters.semesters || []).map(s => <option key={s} value={String(s)}>Sem {s}</option>)}
        </select>

        <select value={selectedClassId} onChange={e => setSelectedClassId(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}>
          <option value="all">All Classes</option>
          {(data?.classes || []).map(c => <option key={c.classId} value={c.classId}>{c.className}</option>)}
        </select>
      </div>

      {error && (
        <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem' }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div style={{
          padding: '10px 14px', borderRadius: '8px', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem',
          background: feedback.type === 'success' ? '#ecfdf5' : '#fef2f2',
          color: feedback.type === 'success' ? '#047857' : '#b91c1c',
          border: `1px solid ${feedback.type === 'success' ? '#a7f3d0' : '#fecaca'}`
        }}>
          {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
          Loading eligible subjects for {data?.hodDepartment || 'department'}...
        </div>
      ) : filteredClasses.length === 0 ? (
        <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
          No in-scope classes match the selected filters.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {filteredClasses.map(cls => {
            const draftSet = draftSelections[cls.classId] || new Set();
            const isSaving = savingClassId === cls.classId;
            const isPending = cls.selectionStatus === 'SELECTION_PENDING';

            return (
              <div key={cls.classId} style={{
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '14px',
                background: '#f8fafc'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a' }}>
                      {cls.className}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                      {cls.programme} • Year {cls.yearLabel} • Sem {cls.semester} • R{cls.regulation} • AY {cls.academicYear}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {isPending ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px', borderRadius: '999px', background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a', fontSize: '0.75rem', fontWeight: 700 }}>
                        <Clock size={12} /> Selection Pending
                      </span>
                    ) : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px', borderRadius: '999px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '0.75rem', fontWeight: 700 }}>
                        <CheckCircle2 size={12} /> Configured ({cls.selectedSubjectCount} saved)
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => setAllForClass(cls, true)}
                      style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.76rem', cursor: 'pointer' }}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllForClass(cls, false)}
                      style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.76rem', cursor: 'pointer' }}
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveClass(cls)}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '5px',
                        padding: '6px 12px', borderRadius: '8px', border: 'none',
                        background: '#2563eb', color: '#fff', fontSize: '0.8rem', fontWeight: 700,
                        cursor: isSaving ? 'not-allowed' : 'pointer', opacity: isSaving ? 0.7 : 1
                      }}
                    >
                      <Save size={14} />
                      {isSaving ? 'Saving...' : `Save (${draftSet.size})`}
                    </button>
                  </div>
                </div>

                {cls.eligibleSubjects.length === 0 ? (
                  <div style={{ fontSize: '0.82rem', color: '#64748b', fontStyle: 'italic' }}>
                    No eligible Theory or Theory-cum-Lab subjects found for this class.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '8px' }}>
                    {cls.eligibleSubjects.map(sub => {
                      const checked = draftSet.has(String(sub.id));
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => toggleSubject(cls.classId, sub.id)}
                          style={{
                            display: 'flex', alignItems: 'flex-start', gap: '8px', textAlign: 'left',
                            padding: '8px 10px', borderRadius: '8px', cursor: 'pointer',
                            border: `1px solid ${checked ? '#3b82f6' : '#cbd5e1'}`,
                            background: checked ? '#eff6ff' : '#fff'
                          }}
                        >
                          {checked ? <CheckSquare size={16} color="#2563eb" style={{ flexShrink: 0, marginTop: '2px' }} /> : <Square size={16} color="#94a3b8" style={{ flexShrink: 0, marginTop: '2px' }} />}
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '0.82rem', color: '#0f172a' }}>
                              {sub.code} <span style={{ fontWeight: 500, color: '#475569' }}>({sub.type})</span>
                            </div>
                            <div style={{ fontSize: '0.78rem', color: '#334155' }}>{sub.name}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
