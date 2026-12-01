import { useState, useEffect, useMemo } from 'react';
import {
  Award, Users, CheckCircle2, XCircle, Building2, GraduationCap, ShieldAlert,
  RefreshCw, FileSpreadsheet, ChevronRight
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts';
import { statsAPI, declarationsAPI } from '../../services/api';

const TABS = [
  { id: 'overview', label: 'College Overview' },
  { id: 'departments', label: 'Department Analysis (II–IV Yr)' },
  { id: 'firstYear', label: 'First Year Analysis' },
  { id: 'pg', label: 'PG Programmes' },
  { id: 'declarations', label: 'HOD Declaration Status' }
];

export default function ExecutiveResultDashboard() {
  const [sessionLabel, setSessionLabel] = useState('internal1');
  const [regulation, setRegulation] = useState('all');
  const [activeTab, setActiveTab] = useState('overview');
  const [analysis, setAnalysis] = useState(null);
  const [declStatus, setDeclStatus] = useState(null);
  const [studentStrength, setStudentStrength] = useState(null);
  const [selectedDept, setSelectedDept] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [pubRes, statusRes, strengthRes] = await Promise.all([
        statsAPI.getPublishedAnalysis(sessionLabel, regulation),
        declarationsAPI.getStatusSummary(sessionLabel, regulation),
        statsAPI.getStudentStrength()
      ]);
      setAnalysis(pubRes);
      setDeclStatus(statusRes);
      setStudentStrength(strengthRes);
    } catch (err) {
      setError(err.message || 'Failed to load published result analysis.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [sessionLabel, regulation]);

  const summary = analysis?.summary || {};
  const college = summary.collegeOverall || {};
  const ug = summary.ugWithoutFirstYear || {};
  const fy = summary.firstYear || {};
  const pg = summary.pg || {};

  const deptChartData = useMemo(() => {
    const list = (analysis?.departments || []).map(d => ({
      name: d.department.replace('Computer Science and Engineering', 'CSE').replace('Information Technology', 'IT').replace('Artificial Intelligence and Data Science', 'AI&DS').replace('Electronics and Communication Engineering', 'ECE').replace('Electrical and Electronics Engineering', 'EEE').replace('Mechanical Engineering', 'Mech').replace('Civil Engineering', 'Civil'),
      passPct: d.passPercentage ?? 0,
      published: d.subjectCount || 0
    }));
    if (fy.subjectCount > 0) {
      list.unshift({ name: 'First Year', passPct: fy.passPercentage ?? 0, published: fy.subjectCount });
    }
    return list;
  }, [analysis, fy]);

  const exportPublishedCSV = () => {
    const rows = analysis?.publishedSubjects || [];
    if (rows.length === 0) return;
    const header = 'Subject Code,Subject Name,Class,Department,Unit,Year,Regulation,Assessment,Enrolled,Appeared,Absent,Passed,Failed,Pass %,Status,Version\n';
    const body = rows.map(r => [
      `"${r.subjectCode || ''}"`,
      `"${(r.subjectName || '').replace(/"/g, '""')}"`,
      `"${r.className || ''}"`,
      `"${r.department || ''}"`,
      `"${r.owningUnit || ''}"`,
      `"${r.yearLabel || ''}"`,
      `"R${r.regulation || ''}"`,
      `"${sessionLabel === 'internal1' ? 'IA1' : 'IA2'}"`,
      r.enrolledCount ?? 0,
      r.appearedCount ?? 0,
      r.absentCount ?? 0,
      r.passedCount ?? 0,
      r.failedCount ?? 0,
      r.passPercentage !== null && r.passPercentage !== undefined ? `${r.passPercentage}%` : 'N/A',
      `"${r.redeclarationPending ? 'Re-declaration Pending' : 'Published'}"`,
      `v${r.snapshotVersion || 1}`
    ].join(',')).join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MarkHub_Published_Results_${sessionLabel}_R${regulation}.csv`;
    a.click();
  };

  const ugStudentsCount = studentStrength?.ugStudents ?? 0;
  const firstYearStudentsCount = studentStrength?.firstYearStudents ?? 0;
  const pgStudentsCount = studentStrength?.pgStudents ?? 0;
  const overallStudentsCount = studentStrength?.overallStudents ?? (ugStudentsCount + firstYearStudentsCount + pgStudentsCount);

  const kpiCards = [
    { label: 'UG Students', sub: 'II, III and IV Years', value: ugStudentsCount, icon: Building2, color: '#2563EB' },
    { label: 'First Year Students', sub: 'I Year UG', value: firstYearStudentsCount, icon: GraduationCap, color: '#0D9488' },
    { label: 'PG Students', sub: 'All Valid PG Programmes', value: pgStudentsCount, icon: Award, color: '#7C3AED' },
    { label: 'Overall Students', sub: 'UG + First Year + PG', value: overallStudentsCount, icon: Users, color: '#800000' }
  ];

  return (
    <div style={{ marginBottom: '24px' }}>
      {/* Header & Assessment/Regulation Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px', padding: '16px 20px', background: 'var(--surface)', borderRadius: '14px', border: '1px solid var(--border-solid)' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 800 }}>College Result Analysis Dashboard</h2>
          <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Showing HOD-approved &amp; published subjects only · Pass threshold: &ge; 50 marks
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-solid)' }}>
            {['internal1', 'internal2'].map(m => (
              <button
                key={m}
                type="button"
                onClick={() => setSessionLabel(m)}
                style={{
                  padding: '7px 14px', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '0.82rem',
                  background: sessionLabel === m ? '#800000' : 'var(--bg)',
                  color: sessionLabel === m ? '#fff' : 'var(--text-primary)'
                }}
              >
                {m === 'internal1' ? 'IA1' : 'IA2'}
              </button>
            ))}
          </div>
          <select
            value={regulation}
            onChange={e => setRegulation(e.target.value)}
            style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', fontWeight: 600, fontSize: '0.82rem' }}
          >
            <option value="all">All Regulations (R-2021 &amp; R-2025)</option>
            <option value="2021">Anna Univ R-2021</option>
            <option value="2025">Anna Univ R-2025</option>
          </select>
          <button type="button" onClick={exportPublishedCSV} disabled={!analysis?.publishedSubjects?.length} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', background: 'var(--bg)', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600 }}>
            <FileSpreadsheet size={14} color="#059669" /> Export CSV
          </button>
          <button type="button" onClick={loadAll} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', background: 'var(--bg)', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600 }}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* Re-declaration Pending Alert */}
      {(college.redeclarationPendingCount || 0) > 0 && (
        <div style={{ marginBottom: '14px', padding: '10px 16px', borderRadius: '10px', background: '#FEF3C7', color: '#92400E', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', fontWeight: 600 }}>
          <ShieldAlert size={16} />
          <span>{college.redeclarationPendingCount} published subject(s) have modified/unlocked marks and are awaiting HOD re-declaration. Last approved snapshots remain displayed.</span>
        </div>
      )}

      {/* KPI Grid (4 Student Strength Cards) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px', marginBottom: '18px' }}>
        {kpiCards.map(card => {
          const Icon = card.icon;
          return (
            <div key={card.label} style={{ background: 'var(--surface)', borderRadius: '12px', padding: '16px 18px', border: '1px solid var(--border-solid)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)' }}>{card.label}</span>
                <Icon size={18} color={card.color} />
              </div>
              <div style={{ fontSize: '1.55rem', fontWeight: 800, color: 'var(--text-primary)' }}>{card.value}</div>
              {card.sub && (
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '3px', fontWeight: 500 }}>{card.sub}</div>
              )}
            </div>
          );
        })}
      </div>

      {/* Navigation Tabs */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' }}>
        {TABS.map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => { setActiveTab(tab.id); setSelectedDept(null); }}
            style={{
              padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--border-solid)', cursor: 'pointer',
              fontWeight: 700, fontSize: '0.82rem',
              background: activeTab === tab.id ? '#800000' : 'var(--surface)',
              color: activeTab === tab.id ? '#fff' : 'var(--text-primary)'
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && <div style={{ padding: '12px', background: '#FEE2E2', color: '#991B1B', borderRadius: '8px', marginBottom: '12px' }}>{error}</div>}

      {loading ? (
        <div style={{ padding: '32px', textAlign: 'center', background: 'var(--surface)', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
          Loading published results...
        </div>
      ) : (
        <div style={{ background: 'var(--surface)', borderRadius: '12px', border: '1px solid var(--border-solid)', padding: '18px' }}>
          {activeTab === 'overview' && (() => {
            const deptsList = analysis?.departments || [];
            const fyList = analysis?.firstYearAnalysis?.classes || [];
            const pgList = analysis?.pgAnalysis || [];
            const ugNoFy = summary.ugWithoutFirstYear || {};
            const ugComb = summary.ugCombined || {};
            const pgSum = summary.pg || {};
            const colSum = summary.collegeOverall || {};

            const ugRegistered = deptsList.reduce((s, d) => s + (Number(d.registered) || 0), 0);
            const fyRegistered = fyList.reduce((s, c) => s + (Number(c.registered) || 0), 0);
            const pgRegistered = pgList.reduce((s, p) => s + (Number(p.enrolled > 0 ? p.enrolled : p.classStrength) || 0), 0);
            const cellStyle = { padding: '8px 10px', border: '1px solid var(--border-solid)', fontSize: '0.82rem' };
            const thStyle = { ...cellStyle, background: '#800000', color: '#fff', fontWeight: 700, textAlign: 'center' };
            const sumRowStyle = { background: '#F0F3F8', fontWeight: 700 };

            return (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      <th style={{ ...thStyle, textAlign: 'left' }}>Department / Programme</th>
                      <th style={thStyle}>Year</th>
                      <th style={thStyle}>Registered</th>
                      <th style={thStyle}>Result Received</th>
                      <th style={thStyle}>Passed</th>
                      <th style={thStyle}>Percentage</th>
                      <th style={thStyle}>Percentage (Overall)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* A. Department-wise UG (II, III, IV Year) */}
                    {deptsList.map((dept) => {
                      const yrs = dept.years || [];
                      return yrs.map((yr, idx) => (
                        <tr key={`${dept.department}-${yr.year}`}>
                          {idx === 0 && (
                            <td rowSpan={yrs.length} style={{ ...cellStyle, fontWeight: 700, verticalAlign: 'middle' }}>
                              {dept.department}
                            </td>
                          )}
                          <td style={{ ...cellStyle, textAlign: 'center', fontWeight: 600 }}>{yr.year}</td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>{yr.registered ?? yr.enrolled ?? 0}</td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>{yr.appeared ?? 0}</td>
                          <td style={{ ...cellStyle, textAlign: 'center', color: '#059669', fontWeight: 600 }}>{yr.subjectCount > 0 ? yr.passed : '—'}</td>
                          <td style={{ ...cellStyle, textAlign: 'center', fontWeight: 600 }}>
                            {yr.subjectCount > 0 && yr.passPercentage !== null ? `${yr.passPercentage}%` : 'Session Not Started'}
                          </td>
                          {idx === 0 && (
                            <td rowSpan={yrs.length} style={{ ...cellStyle, textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>
                              {dept.subjectCount > 0 && dept.passPercentage !== null ? `${dept.passPercentage}%` : '—'}
                            </td>
                          )}
                        </tr>
                      ));
                    })}

                    {/* B. Pass Percentage Without First Year */}
                    <tr style={sumRowStyle}>
                      <td colSpan={2} style={cellStyle}>Pass Percentage Without First Year (Years II, III, IV)</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{ugNoFy.enrolled > 0 ? ugNoFy.enrolled : ugRegistered}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{ugNoFy.appeared ?? 0}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{ugNoFy.passed ?? 0}</td>
                      <td colSpan={2} style={{ ...cellStyle, textAlign: 'center' }}>
                        {ugNoFy.passPercentage !== null && ugNoFy.passPercentage !== undefined ? `${ugNoFy.passPercentage}%` : 'Awaiting Publication'}
                      </td>
                    </tr>

                    {/* C. First Year UG (Separate, Class/Section-wise) */}
                    {fyList.map((c, idx) => (
                      <tr key={c.classId}>
                        {idx === 0 && (
                          <td rowSpan={fyList.length} style={{ ...cellStyle, fontWeight: 700, verticalAlign: 'middle' }}>
                            Science and Humanities (First Year UG)
                          </td>
                        )}
                        <td style={{ ...cellStyle, textAlign: 'left', fontWeight: 600 }}>{c.className}</td>
                        <td style={{ ...cellStyle, textAlign: 'center' }}>{c.registered ?? c.enrolled ?? 0}</td>
                        <td style={{ ...cellStyle, textAlign: 'center' }}>{c.appeared ?? 0}</td>
                        <td style={{ ...cellStyle, textAlign: 'center', color: '#059669', fontWeight: 600 }}>{c.subjectCount > 0 ? c.passed : '—'}</td>
                        <td style={{ ...cellStyle, textAlign: 'center', fontWeight: 600 }}>
                          {c.subjectCount > 0 && c.passPercentage !== null ? `${c.passPercentage}%` : 'Session Not Started'}
                        </td>
                        {idx === 0 && (
                          <td rowSpan={fyList.length} style={{ ...cellStyle, textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>
                            {fy.subjectCount > 0 && fy.passPercentage !== null ? `${fy.passPercentage}%` : '—'}
                          </td>
                        )}
                      </tr>
                    ))}

                    {/* D. Pass Percentage for First Year */}
                    <tr style={sumRowStyle}>
                      <td colSpan={2} style={cellStyle}>Pass Percentage for First Year</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{fy.enrolled > 0 ? fy.enrolled : fyRegistered}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{fy.appeared ?? 0}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{fy.passed ?? 0}</td>
                      <td colSpan={2} style={{ ...cellStyle, textAlign: 'center' }}>
                        {fy.passPercentage !== null && fy.passPercentage !== undefined ? `${fy.passPercentage}%` : 'Awaiting Publication'}
                      </td>
                    </tr>

                    {/* E. UG Overall Pass */}
                    <tr style={{ background: '#E8EEF7', fontWeight: 800 }}>
                      <td colSpan={2} style={cellStyle}>UG Overall Pass (First Year + Years II, III, IV)</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{ugComb.enrolled > 0 ? ugComb.enrolled : (ugRegistered + fyRegistered)}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{ugComb.appeared ?? 0}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{ugComb.passed ?? 0}</td>
                      <td colSpan={2} style={{ ...cellStyle, textAlign: 'center' }}>
                        {ugComb.passPercentage !== null && ugComb.passPercentage !== undefined ? `${ugComb.passPercentage}%` : 'Awaiting Publication'}
                      </td>
                    </tr>

                    {/* F. PG Programme-wise Analysis (All 4 M.E. Programmes, Year I & Year II) */}
                    {pgList.map((prog) => {
                      const yrs = prog.years || [];
                      return yrs.map((yr, idx) => (
                        <tr key={`${prog.programmeCode}-${yr.yearLabel}`}>
                          {idx === 0 && (
                            <td rowSpan={yrs.length} style={{ ...cellStyle, fontWeight: 700, verticalAlign: 'middle' }}>
                              <div>{prog.programmeName}</div>
                              <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                                {prog.parentDepartment} · R{prog.regulation || '2025'}
                              </div>
                            </td>
                          )}
                          <td style={{ ...cellStyle, textAlign: 'center', fontWeight: 600 }}>Year {yr.yearLabel} (Sem {yr.semester})</td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>{yr.enrolled > 0 ? yr.enrolled : yr.classStrength}</td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>{yr.appeared ?? 0}</td>
                          <td style={{ ...cellStyle, textAlign: 'center', color: '#059669', fontWeight: 600 }}>{yr.subjectCount > 0 ? yr.passed : '—'}</td>
                          <td style={{ ...cellStyle, textAlign: 'center', fontWeight: 600 }}>
                            {yr.subjectCount > 0 && yr.passPercentage !== null ? `${yr.passPercentage}%` : yr.status}
                          </td>
                          {idx === 0 && (
                            <td rowSpan={yrs.length} style={{ ...cellStyle, textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>
                              {prog.subjectCount > 0 && prog.passPercentage !== null ? `${prog.passPercentage}%` : prog.status}
                            </td>
                          )}
                        </tr>
                      ));
                    })}

                    {/* G. PG Overall Pass */}
                    <tr style={sumRowStyle}>
                      <td colSpan={2} style={cellStyle}>PG Overall Pass</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{pgSum.enrolled > 0 ? pgSum.enrolled : pgRegistered}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{pgSum.appeared ?? 0}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{pgSum.passed ?? 0}</td>
                      <td colSpan={2} style={{ ...cellStyle, textAlign: 'center' }}>
                        {pgSum.passPercentage !== null && pgSum.passPercentage !== undefined ? `${pgSum.passPercentage}%` : 'Awaiting Publication'}
                      </td>
                    </tr>

                    {/* H. College Overall Pass */}
                    <tr style={{ background: '#E1EBFA', fontWeight: 800, color: '#800000' }}>
                      <td colSpan={2} style={cellStyle}>College Overall Pass (UG + PG)</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{colSum.enrolled > 0 ? colSum.enrolled : (ugRegistered + fyRegistered + pgRegistered)}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{colSum.appeared ?? 0}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{colSum.passed ?? 0}</td>
                      <td colSpan={2} style={{ ...cellStyle, textAlign: 'center' }}>
                        {colSum.passPercentage !== null && colSum.passPercentage !== undefined ? `${colSum.passPercentage}%` : 'Awaiting Publication'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            );
          })()}

          {activeTab === 'departments' && (
            <div>
              <h3 style={{ marginTop: 0, fontSize: '1rem', fontWeight: 800 }}>UG Department-Wise Analysis (II, III &amp; IV Year Only)</h3>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border-solid)', textAlign: 'left' }}>
                      <th style={{ padding: '10px' }}>Department</th>
                      <th style={{ padding: '10px' }}>Published</th>
                      <th style={{ padding: '10px' }}>Enrolled</th>
                      <th style={{ padding: '10px' }}>Appeared</th>
                      <th style={{ padding: '10px' }}>Passed</th>
                      <th style={{ padding: '10px' }}>Failed</th>
                      <th style={{ padding: '10px' }}>Pass %</th>
                      <th style={{ padding: '10px' }}>Drill-Down</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analysis?.departments || []).map(d => (
                      <tr key={d.department} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                        <td style={{ padding: '10px', fontWeight: 700 }}>{d.department}</td>
                        <td style={{ padding: '10px' }}>{d.subjectCount}</td>
                        <td style={{ padding: '10px' }}>{d.enrolled}</td>
                        <td style={{ padding: '10px' }}>{d.appeared}</td>
                        <td style={{ padding: '10px', color: '#059669', fontWeight: 600 }}>{d.passed}</td>
                        <td style={{ padding: '10px', color: '#DC2626', fontWeight: 600 }}>{d.failed}</td>
                        <td style={{ padding: '10px', fontWeight: 700 }}>{d.passPercentage !== null ? `${d.passPercentage}%` : 'Awaiting'}</td>
                        <td style={{ padding: '10px' }}>
                          <button type="button" onClick={() => setSelectedDept(d)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--border-solid)', background: 'var(--bg)', cursor: 'pointer', fontSize: '0.78rem' }}>
                            Inspect <ChevronRight size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {selectedDept && (
                <div style={{ marginTop: '16px', padding: '14px', background: 'var(--bg)', borderRadius: '10px' }}>
                  <h4 style={{ margin: '0 0 8px' }}>{selectedDept.department} — Year &amp; Subject Breakdown</h4>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                    {selectedDept.years.map(y => (
                      <div key={y.year} style={{ padding: '8px 12px', background: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
                        <strong>Year {y.year}:</strong> {y.passPercentage !== null ? `${y.passPercentage}%` : 'Awaiting'} ({y.passed}/{y.enrolled})
                      </div>
                    ))}
                  </div>
                  {selectedDept.subjects.length === 0 ? <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No published subjects.</p> : (
                    <ul style={{ fontSize: '0.82rem', margin: 0, paddingLeft: '18px' }}>
                      {selectedDept.subjects.map(s => (
                        <li key={`${s.subjectId}-${s.classId}`}>
                          <strong>{s.subjectCode}</strong> ({s.className}, Yr {s.yearLabel}, R{s.regulation}): {s.passedCount}/{s.enrolledCount} ({s.passPercentage}%)
                          {s.redeclarationPending && <span style={{ color: '#B45309', marginLeft: '6px', fontWeight: 700 }}>[Re-declaration Pending]</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'firstYear' && (
            <div>
              <h3 style={{ marginTop: 0, fontSize: '1rem', fontWeight: 800 }}>First Year Result Analysis (Class &amp; Section-Wise)</h3>
              {(analysis?.firstYearAnalysis?.classes || []).length === 0 ? (
                <p style={{ color: 'var(--text-muted)' }}>No First Year subjects published yet.</p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                    <thead>
                      <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border-solid)', textAlign: 'left' }}>
                        <th style={{ padding: '10px' }}>Class / Programme</th>
                        <th style={{ padding: '10px' }}>Department</th>
                        <th style={{ padding: '10px' }}>Regulation</th>
                        <th style={{ padding: '10px' }}>Year</th>
                        <th style={{ padding: '10px' }}>Semester</th>
                        <th style={{ padding: '10px' }}>Overall Count</th>
                        <th style={{ padding: '10px' }}>Pass Count</th>
                        <th style={{ padding: '10px' }}>Fail Count</th>
                        <th style={{ padding: '10px' }}>Pass Percentage</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.firstYearAnalysis.classes.map(c => (
                        <tr key={c.classId} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                          <td style={{ padding: '10px', fontWeight: 700 }}>{c.className}</td>
                          <td style={{ padding: '10px' }}>{c.department || 'Science and Humanities'}</td>
                          <td style={{ padding: '10px' }}>R{c.subjects?.[0]?.regulation || (regulation === 'all' ? '2025' : regulation)}</td>
                          <td style={{ padding: '10px' }}>I</td>
                          <td style={{ padding: '10px' }}>Sem {c.subjects?.[0]?.semester || 1}</td>
                          <td style={{ padding: '10px', fontWeight: 600 }}>{c.enrolled}</td>
                          <td style={{ padding: '10px', color: '#059669', fontWeight: 600 }}>{c.passed}</td>
                          <td style={{ padding: '10px', color: '#DC2626', fontWeight: 600 }}>{c.failed}</td>
                          <td style={{ padding: '10px', fontWeight: 700 }}>{c.passPercentage !== null ? `${c.passPercentage}%` : 'Session Not Started'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'pg' && (
            <div>
              <h3 style={{ marginTop: 0, fontSize: '1rem', fontWeight: 800 }}>Postgraduate Programmes (Anna University M.E. Regulation 2025)</h3>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border-solid)', textAlign: 'left' }}>
                      <th style={{ padding: '10px' }}>PG Programme</th>
                      <th style={{ padding: '10px' }}>Department</th>
                      <th style={{ padding: '10px' }}>Regulation</th>
                      <th style={{ padding: '10px' }}>Year</th>
                      <th style={{ padding: '10px' }}>Semester</th>
                      <th style={{ padding: '10px' }}>Overall Count</th>
                      <th style={{ padding: '10px' }}>Pass Count</th>
                      <th style={{ padding: '10px' }}>Fail Count</th>
                      <th style={{ padding: '10px' }}>Pass Percentage / Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analysis?.pgAnalysis || []).flatMap(p =>
                      (p.years || []).map(y => (
                        <tr key={`${p.programmeCode}-${y.yearLabel}`} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                          <td style={{ padding: '10px', fontWeight: 700 }}>{p.programmeName}</td>
                          <td style={{ padding: '10px' }}>{p.parentDepartment}</td>
                          <td style={{ padding: '10px' }}>R{p.regulation || '2025'}</td>
                          <td style={{ padding: '10px', fontWeight: 600 }}>Year {y.yearLabel}</td>
                          <td style={{ padding: '10px' }}>Sem {y.semester}</td>
                          <td style={{ padding: '10px', fontWeight: 600 }}>{y.enrolled > 0 ? y.enrolled : y.classStrength}</td>
                          <td style={{ padding: '10px', color: '#059669', fontWeight: 600 }}>{y.subjectCount > 0 ? y.passed : '—'}</td>
                          <td style={{ padding: '10px', color: '#DC2626', fontWeight: 600 }}>{y.subjectCount > 0 ? y.failed : '—'}</td>
                          <td style={{ padding: '10px', fontWeight: 700 }}>
                            {y.subjectCount > 0 && y.passPercentage !== null
                              ? `${y.passPercentage}%${y.redeclarationPendingCount > 0 ? ' (Re-declaration Pending)' : ''}`
                              : y.status}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'declarations' && (
            <div>
              <h3 style={{ marginTop: 0, fontSize: '1rem', fontWeight: 800 }}>HOD Result Declaration Status</h3>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border-solid)', textAlign: 'left' }}>
                    <th style={{ padding: '10px' }}>Department</th>
                    <th style={{ padding: '10px' }}>Eligible Subjects</th>
                    <th style={{ padding: '10px' }}>Published</th>
                    <th style={{ padding: '10px' }}>Pending</th>
                    <th style={{ padding: '10px' }}>Re-declaration Pending</th>
                    <th style={{ padding: '10px' }}>Completion</th>
                  </tr>
                </thead>
                <tbody>
                  {(declStatus?.departments || []).map(d => (
                    <tr key={d.department} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                      <td style={{ padding: '10px', fontWeight: 700 }}>{d.department}</td>
                      <td style={{ padding: '10px' }}>{d.eligibleSubjects}</td>
                      <td style={{ padding: '10px', color: '#059669', fontWeight: 700 }}>{d.publishedSubjects}</td>
                      <td style={{ padding: '10px', color: '#D97706', fontWeight: 700 }}>{d.pendingSubjects}</td>
                      <td style={{ padding: '10px', color: '#DC2626', fontWeight: 700 }}>{d.redeclarationRequired}</td>
                      <td style={{ padding: '10px', fontWeight: 700 }}>{d.completionPct}%</td>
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
