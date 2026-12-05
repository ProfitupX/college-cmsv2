import { useState, useEffect, useMemo } from 'react';
import {
  Users, Building, Activity,
  Award, Download, GraduationCap
} from 'lucide-react';
import {
  Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell
} from 'recharts';
import { statsAPI, classesAPI } from '../../services/api';
import { generateCollegeOverviewPDF } from '../../services/pdfReportGenerator';
import { useAuth } from '../../context/AuthContext';
import { ACADEMIC_UNITS_METRICS, getPGProgrammeByClass } from '../../utils/academicProgrammes';
import ExecutiveResultDashboard from './ExecutiveResultDashboard';
import styles from './PrincipalDashboard.module.css';

const DemographicsTooltip = ({ active, payload }) => {
  if (active && payload && payload.length) {
    const d = payload[0].payload;
    return (
      <div className={styles.customTooltip}>
        <div style={{ fontWeight: 700, color: d.color, marginBottom: '2px' }}>{d.fullName}</div>
        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
          Students: <strong>{d.value}</strong> ({d.pct}%)
        </div>
      </div>
    );
  }
  return null;
};

export default function PrincipalDashboard() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [classesList, setClassesList] = useState([]);

  // Compute live PG student strength from actual class records (zero hardcoding)
  const pgStudentsCount = useMemo(() => {
    return (classesList || []).filter(c => {
      const isPG = getPGProgrammeByClass(c);
      return Boolean(isPG);
    }).reduce((sum, c) => sum + (parseInt(c.student_count, 10) || 0), 0);
  }, [classesList]);

  // Load college overview stats
  useEffect(() => {
    statsAPI.getCollegeStats()
      .then((res) => {
        setData(res);
      })
      .catch(() => setError('Failed to load college statistics.'))
      .finally(() => setLoading(false));

    classesAPI.getAll()
      .then((res) => setClassesList(Array.isArray(res) ? res : []))
      .catch(() => { });
  }, []);

  const handleDownloadOverviewReport = async () => {
    try {
      await generateCollegeOverviewPDF({
        overview: data.overview,
        departmentStats: data.departmentStats,
        user
      });
    } catch (err) {
      alert('Failed to generate overview report: ' + err.message);
    }
  };

if (loading) {
  return (
    <div className={styles.loadingWrapper}>
      <div className={styles.spinner}></div>
      <p>Loading NSCET-MarkHub Executive Dashboard...</p>
    </div>
  );
}

if (error) {
  return (
    <div className={styles.errorWrapper}>
      <Activity size={32} />
      <p>{error}</p>
    </div>
  );
}

const { overview, departmentStats } = data;

const DEPT_SHORT_NAMES = {
  'Artificial Intelligence and Data Science': 'AI & DS',
  'Civil Engineering': 'Civil',
  'Computer Science and Engineering': 'CSE',
  'Electrical and Electronics Engineering': 'EEE',
  'Electronics and Communication Engineering': 'ECE',
  'Information Technology': 'IT',
  'Mechanical Engineering': 'Mech',
  'Science and Humanities': 'S&H (1st Yr)'
};

const DEPT_PALETTE = [
  '#800000', // Maroon / Primary
  '#2563EB', // Royal Blue
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#8B5CF6', // Purple
  '#06B6D4', // Cyan
  '#EC4899', // Pink
  '#4F46E5'  // Indigo
];

const totalStudentsCount = departmentStats.reduce((sum, d) => sum + (parseInt(d.totalStudents) || 0), 0);

const pieData = departmentStats.map((dept, idx) => {
  const shortName = DEPT_SHORT_NAMES[dept.department] || dept.department.replace('Engineering', 'Engg');
  const color = DEPT_PALETTE[idx % DEPT_PALETTE.length];
  const val = parseInt(dept.totalStudents) || 0;
  const pct = totalStudentsCount > 0 ? ((val / totalStudentsCount) * 100).toFixed(1) : '0.0';
  return {
    name: shortName,
    fullName: dept.department,
    value: val,
    color,
    pct
  };
});

return (
  <div className={styles.principalContainer}>
    {/* IA1 & IA2 Result Analysis driven by HOD-selected subjects (Shared Principal & VP) */}
    <ExecutiveResultDashboard />

    {/* Top Action Bar */}
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: 'var(--text-primary)' }}>
          Executive Dashboard
        </h2>
        <p style={{ margin: '2px 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          Centralized Academic Performance & Continuous Assessment Reports
        </p>
      </div>
      <button
        onClick={handleDownloadOverviewReport}
        style={{
          display: 'flex', alignItems: 'center', gap: '8px',
          background: 'var(--primary)', color: '#fff',
          padding: '8px 16px', borderRadius: '8px',
          border: 'none', cursor: 'pointer', fontSize: '0.85rem', fontWeight: '600'
        }}
      >
        <Download size={15} /> Download College Overview
      </button>
    </div>

    {/* Overview Stats Grid: 4 Core Institutional KPI Cards */}
    <div className={styles.statsGrid}>
      <div className={styles.statCard}>
        <div className={styles.statIconWrapper} style={{ backgroundColor: 'rgba(37, 99, 235, 0.1)', color: '#2563EB' }}>
          <Building size={24} />
        </div>
        <div className={styles.statInfo}>
          <h3>UG Departments</h3>
          <h2>{ACADEMIC_UNITS_METRICS.ugDepartmentsCount}</h2>
        </div>
      </div>

      <div className={styles.statCard}>
        <div className={styles.statIconWrapper} style={{ backgroundColor: 'rgba(124, 58, 237, 0.1)', color: '#7C3AED' }}>
          <GraduationCap size={24} />
        </div>
        <div className={styles.statInfo}>
          <h3>PG Programmes</h3>
          <h2>{ACADEMIC_UNITS_METRICS.pgProgrammesCount}</h2>
        </div>
      </div>

      <div className={styles.statCard}>
        <div className={styles.statIconWrapper} style={{ backgroundColor: 'rgba(16, 185, 129, 0.1)', color: '#10B981' }}>
          <Award size={24} />
        </div>
        <div className={styles.statInfo}>
          <h3>Total Academic Units</h3>
          <h2>{ACADEMIC_UNITS_METRICS.totalAcademicUnits}</h2>
        </div>
      </div>

      <div className={styles.statCard}>
        <div className={styles.statIconWrapper} style={{ backgroundColor: 'rgba(236, 72, 153, 0.1)', color: '#EC4899' }}>
          <Users size={24} />
        </div>
        <div className={styles.statInfo}>
          <h3>PG Student Strength</h3>
          <h2>{pgStudentsCount || 0}</h2>
        </div>
      </div>
    </div>

    {/* Charts Section */}
    <div className={styles.chartsWrapper}>
      <div className={styles.chartCard}>
        <div className={styles.chartHeader}>
          <Users size={20} className={styles.chartIcon} />
          <div>
            <h3>Student Demographics</h3>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Total: <strong>{totalStudentsCount} Students</strong> across 8 Departments
            </p>
          </div>
        </div>
        <div className={styles.chartBody}>
          <div className={styles.demographicsContainer}>
            <div className={styles.demographicsChartWrapper}>
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={80}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {pieData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip content={<DemographicsTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            </div>

            {/* Clean Structured Legend Grid with Badges (No Overflow) */}
            <div className={styles.demographicsLegendGrid}>
              {pieData.map(item => (
                <div key={item.name} className={styles.legendItem} title={`${item.fullName}: ${item.value} students`}>
                  <div className={styles.legendLeft}>
                    <span className={styles.legendDot} style={{ backgroundColor: item.color }} />
                    <span className={styles.legendLabel}>{item.name}</span>
                  </div>
                  <span className={styles.legendValue}>{item.value} ({item.pct}%)</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
);
}
