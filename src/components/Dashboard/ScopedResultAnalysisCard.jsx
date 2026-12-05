import { useState, useEffect } from 'react';
import { Award, RefreshCw, TrendingUp, AlertCircle } from 'lucide-react';
import { resultAnalysisAPI } from '../../services/api';

function formatPct(val) {
  return val !== null && val !== undefined ? `${val}%` : '—';
}

function formatDelta(val) {
  if (val === null || val === undefined) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val}%`;
}

function MetricCard({ title, m, accent }) {
  return (
    <div style={{
      border: '1px solid #e2e8f0',
      borderRadius: '10px',
      padding: '12px 14px',
      background: '#fff',
      borderTop: `3px solid ${accent}`
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0f172a' }}>{title}</span>
        <span style={{ fontWeight: 800, fontSize: '1.1rem', color: accent }}>
          {formatPct(m?.passPercentage)}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', fontSize: '0.78rem' }}>
        <div><span style={{ color: '#64748b' }}>Appeared:</span> <strong>{m?.appeared ?? 0}</strong></div>
        <div><span style={{ color: '#047857' }}>Passed:</span> <strong>{m?.passed ?? 0}</strong></div>
        <div><span style={{ color: '#b91c1c' }}>Failed:</span> <strong>{m?.failed ?? 0}</strong></div>
        <div><span style={{ color: '#b45309' }}>Absent:</span> <strong>{m?.absent ?? 0}</strong></div>
        <div><span style={{ color: '#475569' }}>Not Entered:</span> <strong>{m?.notEntered ?? 0}</strong></div>
        <div><span style={{ color: '#64748b' }}>No Session:</span> <strong>{m?.sessionNotCreated ?? 0}</strong></div>
      </div>
      <div style={{ marginTop: '8px', fontSize: '0.73rem', color: '#64748b' }}>
        Student-subject assessment records: <strong>{m?.totalSlots ?? 0}</strong>
      </div>
    </div>
  );
}

export default function ScopedResultAnalysisCard({ mode = 'hod' }) {
  const isHod = mode === 'hod';
  const [academicYear, setAcademicYear] = useState('all');
  const [regulation, setRegulation] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const res = isHod
        ? await resultAnalysisAPI.getHodSummary({ academicYear, regulation })
        : await resultAnalysisAPI.getClassInchargeSummary({ academicYear, regulation });
      setData(res);
    } catch (err) {
      setError(err?.message || 'Failed to load IA1 & IA2 aggregate result analysis.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [mode, academicYear, regulation]);

  const overall = isHod ? (data?.departmentOverall || {}) : (data?.overall || {});
  const ia1 = overall.ia1 || {};
  const ia2 = overall.ia2 || {};
  const comp = overall.comparison || {};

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
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}>
            <Award size={20} color="#059669" />
            <span>
              {isHod
                ? `Department IA1 & IA2 Aggregate Result Analysis${data?.hodDepartment ? ` (${data.hodDepartment})` : ''}`
                : 'Class In-charge IA1 & IA2 Aggregate Result Analysis'}
            </span>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#475569' }}>
            Aggregate-only results using HOD-selected Theory &amp; Theory-cum-Lab subjects and <code>internal_exam_mark</code> (&ge; {data?.passThreshold ?? 50} PASS). Counts represent <strong>student-subject assessment records</strong>; Pass % = Passed / Appeared &times; 100.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            value={academicYear}
            onChange={e => setAcademicYear(e.target.value)}
            style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
          >
            <option value="all">All Academic Years</option>
            {(data?.availableAcademicYears || []).map(ay => <option key={ay} value={ay}>{ay}</option>)}
          </select>

          <select
            value={regulation}
            onChange={e => setRegulation(e.target.value)}
            style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
          >
            <option value="all">All Regulations</option>
            <option value="2021">Regulation 2021</option>
            <option value="2025">Regulation 2025</option>
          </select>

          <button
            type="button"
            onClick={loadData}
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

      {error && (
        <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem' }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
          Loading IA1 &amp; IA2 aggregate analysis...
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '0.8rem' }}>
            <span style={{ padding: '4px 10px', borderRadius: '999px', background: '#f1f5f9', fontWeight: 700 }}>
              Classes: {overall.totalClasses ?? 0}
            </span>
            <span style={{ padding: '4px 10px', borderRadius: '999px', background: '#ecfdf5', color: '#047857', fontWeight: 700 }}>
              Configured: {overall.configuredClasses ?? 0}
            </span>
            <span style={{ padding: '4px 10px', borderRadius: '999px', background: '#fffbeb', color: '#b45309', fontWeight: 700 }}>
              Selection Pending: {overall.selectionPendingClasses ?? 0}
            </span>
            <span style={{ padding: '4px 10px', borderRadius: '999px', background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <TrendingUp size={13} /> IA2 vs IA1: {formatDelta(comp.passPctDelta)}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
            <MetricCard title="Internal Assessment 1 (IA1)" m={ia1} accent="#2563eb" />
            <MetricCard title="Internal Assessment 2 (IA2)" m={ia2} accent="#059669" />
          </div>

          {isHod && (data?.yearWise || []).length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '9px' }}>Academic Year Group</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Configured / Total</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>IA1 Pass %</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>IA2 Pass %</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {data.yearWise.map(y => (
                    <tr key={y.yearKey} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '9px', fontWeight: 700 }}>{y.label}</td>
                      <td style={{ padding: '9px', textAlign: 'center' }}>{y.configuredClasses} / {y.totalClasses}</td>
                      <td style={{ padding: '9px', textAlign: 'center', fontWeight: 700, color: '#2563eb' }}>{formatPct(y.ia1?.passPercentage)}</td>
                      <td style={{ padding: '9px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>{formatPct(y.ia2?.passPercentage)}</td>
                      <td style={{ padding: '9px', textAlign: 'center', fontWeight: 700 }}>{formatDelta(y.comparison?.passPctDelta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(data?.classWise || []).length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '9px' }}>Class / Section</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Selection Status</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Subjects</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>IA1 Pass %</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>IA2 Pass %</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {data.classWise.map(c => (
                    <tr key={c.classId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '9px', fontWeight: 700 }}>{c.className}</td>
                      <td style={{ padding: '9px', textAlign: 'center' }}>
                        {c.selectionStatus === 'SELECTION_PENDING' ? (
                          <span style={{ padding: '3px 8px', borderRadius: '999px', background: '#fffbeb', color: '#b45309', fontWeight: 700, fontSize: '0.74rem' }}>
                            Selection Pending
                          </span>
                        ) : (
                          <span style={{ padding: '3px 8px', borderRadius: '999px', background: '#ecfdf5', color: '#047857', fontWeight: 700, fontSize: '0.74rem' }}>
                            {c.selectionStatus === 'CONFIGURED_EMPTY' ? 'Configured (0)' : 'Configured'}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '9px', textAlign: 'center' }}>{c.selectedSubjectCount}</td>
                      <td style={{ padding: '9px', textAlign: 'center', fontWeight: 700, color: '#2563eb' }}>{formatPct(c.ia1?.passPercentage)}</td>
                      <td style={{ padding: '9px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>{formatPct(c.ia2?.passPercentage)}</td>
                      <td style={{ padding: '9px', textAlign: 'center', fontWeight: 700 }}>{formatDelta(c.comparison?.passPctDelta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
