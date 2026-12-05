import { useState, useEffect, useMemo } from 'react';
import {
  Award, CheckCircle2, Clock, RefreshCw, FileSpreadsheet, TrendingUp, AlertCircle
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts';
import { resultAnalysisAPI } from '../../services/api';

const TABS = [
  { id: 'overview', label: 'College Overall' },
  { id: 'departments', label: 'Department-wise' },
  { id: 'years', label: 'Year-wise' },
  { id: 'classes', label: 'Class / Section-wise' },
  { id: 'hodStatus', label: 'HOD Selection Status' }
];

function formatPct(val) {
  return val !== null && val !== undefined ? `${val}%` : '—';
}

function formatDelta(val) {
  if (val === null || val === undefined) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val}%`;
}

function MetricBlock({ title, m, accent }) {
  return (
    <div style={{
      border: '1px solid #e2e8f0',
      borderRadius: '10px',
      padding: '14px',
      background: '#fff',
      borderTop: `3px solid ${accent}`
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
        <span style={{ fontWeight: 700, fontSize: '0.92rem', color: '#0f172a' }}>{title}</span>
        <span style={{ fontWeight: 800, fontSize: '1.15rem', color: accent }}>
          {formatPct(m?.passPercentage)}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', fontSize: '0.78rem' }}>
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

export default function ExecutiveResultDashboard() {
  const [academicYear, setAcademicYear] = useState('all');
  const [regulation, setRegulation] = useState('all');
  const [activeTab, setActiveTab] = useState('overview');
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadSummary = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await resultAnalysisAPI.getPrincipalSummary({
        academicYear,
        regulation
      });
      setSummary(res);
    } catch (err) {
      setError(err?.message || 'Failed to load IA1 & IA2 result analysis.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary();
  }, [academicYear, regulation]);

  const college = summary?.collegeOverall || {};
  const ia1 = college.ia1 || {};
  const ia2 = college.ia2 || {};
  const comp = college.comparison || {};

  const deptChartData = useMemo(() => {
    return (summary?.departmentWise || []).map(d => ({
      name: d.department
        .replace('Computer Science and Engineering', 'CSE')
        .replace('Information Technology', 'IT')
        .replace('Artificial Intelligence and Data Science', 'AI&DS')
        .replace('Electronics and Communication Engineering', 'ECE')
        .replace('Electrical and Electronics Engineering', 'EEE')
        .replace('Mechanical Engineering', 'Mech')
        .replace('Civil Engineering', 'Civil')
        .replace('Science and Humanities', 'S&H'),
      IA1: d.ia1?.passPercentage ?? 0,
      IA2: d.ia2?.passPercentage ?? 0
    }));
  }, [summary]);

  const exportAggregateCSV = () => {
    const rows = summary?.classWise || [];
    if (!rows.length) return;
    const header = [
      'Class', 'Department', 'Programme', 'Year', 'Semester', 'Academic Year', 'Regulation',
      'Selection Status', 'Selected Subjects', 'Enrolled Students',
      'IA1 Appeared', 'IA1 Passed', 'IA1 Failed', 'IA1 Absent', 'IA1 Not Entered', 'IA1 Session Not Created', 'IA1 Pass %',
      'IA2 Appeared', 'IA2 Passed', 'IA2 Failed', 'IA2 Absent', 'IA2 Not Entered', 'IA2 Session Not Created', 'IA2 Pass %',
      'Pass % Delta (IA2 - IA1)'
    ].join(',') + '\n';

    const body = rows.map(r => [
      `"${r.className}"`,
      `"${r.department}"`,
      `"${r.programme}"`,
      `"${r.yearLabel}"`,
      r.semester,
      `"${r.academicYear}"`,
      `"R${r.regulation}"`,
      `"${r.selectionStatus}"`,
      r.selectedSubjectCount ?? 0,
      r.enrolledStudents ?? 0,
      r.ia1?.appeared ?? 0,
      r.ia1?.passed ?? 0,
      r.ia1?.failed ?? 0,
      r.ia1?.absent ?? 0,
      r.ia1?.notEntered ?? 0,
      r.ia1?.sessionNotCreated ?? 0,
      r.ia1?.passPercentage !== null && r.ia1?.passPercentage !== undefined ? `${r.ia1.passPercentage}%` : 'N/A',
      r.ia2?.appeared ?? 0,
      r.ia2?.passed ?? 0,
      r.ia2?.failed ?? 0,
      r.ia2?.absent ?? 0,
      r.ia2?.notEntered ?? 0,
      r.ia2?.sessionNotCreated ?? 0,
      r.ia2?.passPercentage !== null && r.ia2?.passPercentage !== undefined ? `${r.ia2.passPercentage}%` : 'N/A',
      r.comparison?.passPctDelta !== null && r.comparison?.passPctDelta !== undefined ? `${r.comparison.passPctDelta}%` : 'N/A'
    ].join(',')).join('\n');

    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MarkHub_IA1_IA2_Aggregate_Analysis_R${regulation}.csv`;
    a.click();
  };

  return (
    <div style={{
      background: 'var(--surface-card, #fff)',
      border: '1px solid var(--border-color, #e2e8f0)',
      borderRadius: '14px',
      padding: '20px',
      marginBottom: '20px',
      boxShadow: '0 2px 12px rgba(15, 23, 42, 0.05)'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.1rem', fontWeight: 800, color: '#0f172a' }}>
            <Award size={20} color="#2563eb" />
            <span>IA1 &amp; IA2 Result Analysis (HOD-Selected Theory Subjects)</span>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#475569' }}>
            Uses strictly <code>internal_exam_mark</code> (&ge; {summary?.passThreshold ?? 50} PASS) across identical HOD-selected subjects for IA1 &amp; IA2. Counts represent <strong>student-subject assessment records</strong> (Enrolled &times; Selected Subjects); Pass % = Passed / Appeared &times; 100.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            value={academicYear}
            onChange={e => setAcademicYear(e.target.value)}
            style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
          >
            <option value="all">All Academic Years</option>
            {(summary?.availableAcademicYears || []).map(ay => (
              <option key={ay} value={ay}>{ay}</option>
            ))}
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
            onClick={exportAggregateCSV}
            disabled={!summary?.classWise?.length}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1',
              background: '#fff', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer'
            }}
          >
            <FileSpreadsheet size={14} />
            Export Aggregate CSV
          </button>

          <button
            type="button"
            onClick={loadSummary}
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

      {/* Tabs */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px', marginBottom: '16px' }}>
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            style={{
              padding: '7px 14px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer',
              background: activeTab === t.id ? '#2563eb' : '#f1f5f9',
              color: activeTab === t.id ? '#fff' : '#334155'
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem' }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
          Loading IA1 &amp; IA2 aggregate result analysis...
        </div>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', fontSize: '0.82rem' }}>
                <span style={{ padding: '5px 12px', borderRadius: '999px', background: '#f1f5f9', fontWeight: 700 }}>
                  Total Classes: {college.totalClasses ?? 0}
                </span>
                <span style={{ padding: '5px 12px', borderRadius: '999px', background: '#ecfdf5', color: '#047857', fontWeight: 700 }}>
                  Configured: {college.configuredClasses ?? 0}
                </span>
                <span style={{ padding: '5px 12px', borderRadius: '999px', background: '#fffbeb', color: '#b45309', fontWeight: 700 }}>
                  Selection Pending: {college.selectionPendingClasses ?? 0}
                </span>
                <span style={{ padding: '5px 12px', borderRadius: '999px', background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <TrendingUp size={13} /> IA2 vs IA1: {formatDelta(comp.passPctDelta)}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
                <MetricBlock title="Internal Assessment 1 (IA1)" m={ia1} accent="#2563eb" />
                <MetricBlock title="Internal Assessment 2 (IA2)" m={ia2} accent="#059669" />
              </div>

              {deptChartData.length > 0 && (
                <div style={{ height: '260px', width: '100%', marginTop: '6px' }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={deptChartData} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="IA1" fill="#2563eb" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="IA2" fill="#059669" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          {activeTab === 'departments' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '10px' }}>Department</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Configured / Total</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA1 Appeared / Passed</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA1 Pass %</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA2 Appeared / Passed</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA2 Pass %</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary?.departmentWise || []).map(d => (
                    <tr key={d.department} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '10px', fontWeight: 700 }}>{d.department}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{d.configuredClasses} / {d.totalClasses}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{d.ia1.appeared} / {d.ia1.passed}</td>
                      <td style={{ padding: '10px', textAlign: 'center', fontWeight: 700, color: '#2563eb' }}>{formatPct(d.ia1.passPercentage)}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{d.ia2.appeared} / {d.ia2.passed}</td>
                      <td style={{ padding: '10px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>{formatPct(d.ia2.passPercentage)}</td>
                      <td style={{ padding: '10px', textAlign: 'center', fontWeight: 700 }}>{formatDelta(d.comparison?.passPctDelta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'years' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '10px' }}>Academic Year Group</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Configured / Total</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA1 Appeared / Passed</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA1 Pass %</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA2 Appeared / Passed</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>IA2 Pass %</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary?.yearWise || []).map(y => (
                    <tr key={y.yearKey} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '10px', fontWeight: 700 }}>{y.label}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{y.configuredClasses} / {y.totalClasses}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{y.ia1.appeared} / {y.ia1.passed}</td>
                      <td style={{ padding: '10px', textAlign: 'center', fontWeight: 700, color: '#2563eb' }}>{formatPct(y.ia1.passPercentage)}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{y.ia2.appeared} / {y.ia2.passed}</td>
                      <td style={{ padding: '10px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>{formatPct(y.ia2.passPercentage)}</td>
                      <td style={{ padding: '10px', textAlign: 'center', fontWeight: 700 }}>{formatDelta(y.comparison?.passPctDelta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'classes' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '9px' }}>Class / Section</th>
                    <th style={{ padding: '9px' }}>Department</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Selection Status</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Subjects</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>IA1 Pass %</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>IA2 Pass %</th>
                    <th style={{ padding: '9px', textAlign: 'center' }}>Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary?.classWise || []).map(c => (
                    <tr key={c.classId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '9px', fontWeight: 700 }}>{c.className}</td>
                      <td style={{ padding: '9px' }}>{c.department}</td>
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

          {activeTab === 'hodStatus' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '10px' }}>Department</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Total Classes</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Configured</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Selection Pending</th>
                    <th style={{ padding: '10px', textAlign: 'center' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary?.hodSelectionStatus || []).map(h => (
                    <tr key={h.department} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '10px', fontWeight: 700 }}>{h.department}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{h.totalClasses}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{h.configuredClasses}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>{h.selectionPendingClasses}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>
                        {h.status === 'COMPLETED' ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px', background: '#ecfdf5', color: '#047857', fontWeight: 700, fontSize: '0.75rem' }}>
                            <CheckCircle2 size={12} /> Completed
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px', background: '#fffbeb', color: '#b45309', fontWeight: 700, fontSize: '0.75rem' }}>
                            <Clock size={12} /> {h.status === 'PARTIAL' ? 'Partial' : 'Selection Pending'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
