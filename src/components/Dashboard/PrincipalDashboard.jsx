import { useState, useEffect, useMemo, Fragment } from 'react';
import {
  Users, Building, UserCheck, Activity,
  TrendingUp, Award, FileText, Download, FileSpreadsheet, GraduationCap, RefreshCw
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend
} from 'recharts';
import { statsAPI, classesAPI, subjectsAPI } from '../../services/api';
import { generateCollegeOverviewPDF, generateContinuousAssessmentAnalysisPDF } from '../../services/pdfReportGenerator';
import { useAuth } from '../../context/AuthContext';
import { ACADEMIC_UNITS_METRICS, getPGProgrammeByClass, PG_PROGRAMMES } from '../../utils/academicProgrammes';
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
  const [caData, setCaData] = useState(null);
  const [caMode, setCaMode] = useState('internal1');
  const [loading, setLoading] = useState(true);
  const [caLoading, setCaLoading] = useState(false);
  const [error, setError] = useState('');
  const [classesList, setClassesList] = useState([]);
  const [subjectsList, setSubjectsList] = useState([]);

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

    subjectsAPI.getAll()
      .then((res) => setSubjectsList(Array.isArray(res) ? res : []))
      .catch(() => { });
  }, []);

  // Load Continuous Assessment Analysis data
  useEffect(() => {
    setCaLoading(true);
    statsAPI.getContinuousAssessment(caMode)
      .then((res) => {
        setCaData(res);
      })
      .catch((err) => console.error('Failed to load CA stats:', err))
      .finally(() => setCaLoading(false));
  }, [caMode]);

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

  // Deduplicate and sanitize CA departments: under Science & Humanities, remove unwanted general I CSE entry
  const sanitizedCaDepartments = useMemo(() => {
    if (!caData?.departments) return [];
    return caData.departments.map(dept => {
      const full = (dept.departmentFullName || '').toLowerCase();
      const short = (dept.department || '').toLowerCase();
      const isComputer = full.includes('computer') || short.includes('cse');
      const isSH = !isComputer && (full.includes('science') || full.includes('humanities') || short.includes('science') || short.includes('s&h'));
      if (!isSH || !Array.isArray(dept.years)) return dept;

      const hasCseSectioned = dept.years.some(yr => {
        const y = String(yr.year || '').toUpperCase();
        return y.includes('CSE-A') || y.includes('CSE A') || y.includes('CSE_A') ||
          y.includes('CSE-B') || y.includes('CSE B') || y.includes('CSE_B');
      });

      if (!hasCseSectioned) return dept;

      const filteredYears = dept.years.filter(yr => {
        const y = String(yr.year || '').trim().toUpperCase();
        const isCse = y.includes('CSE');
        const isSectioned = y.includes('CSE-A') || y.includes('CSE A') || y.includes('CSE_A') ||
          y.includes('CSE-B') || y.includes('CSE B') || y.includes('CSE_B');
        return !(isCse && !isSectioned);
      });

      const deptStrength = filteredYears.reduce((acc, y) => acc + (parseInt(y.strength) || 0), 0);
      const deptPassed = filteredYears.reduce((acc, y) => acc + (parseInt(y.passed) || 0), 0);
      const deptOverallPct = deptStrength > 0 ? ((deptPassed / deptStrength) * 100).toFixed(2) : '0.00';

      return {
        ...dept,
        years: filteredYears,
        deptStrength,
        deptPassed,
        deptOverallPct
      };
    });
  }, [caData]);

  const sanitizedSummary = useMemo(() => {
    if (!caData?.summary) return null;
    const shDept = (sanitizedCaDepartments || []).find(d =>
      (d.department || '').toLowerCase().includes('science') ||
      (d.departmentFullName || '').toLowerCase().includes('science')
    );
    const shStrength = shDept?.deptStrength ?? (caData.summary.firstYear?.strength || 0);
    const shPassed = shDept?.deptPassed ?? (caData.summary.firstYear?.passed || 0);
    const shPct = caData.summary.firstYear?.percentage !== undefined && caData.summary.firstYear?.percentage !== null
      ? caData.summary.firstYear.percentage
      : (shStrength > 0 && shPassed > 0 ? ((shPassed / shStrength) * 100).toFixed(2) : null);

    const ugWithoutFirstYearStrength = caData.summary.withoutFirstYear?.strength || 0;
    const ugWithoutFirstYearPassed = caData.summary.withoutFirstYear?.passed || 0;
    const ugWithoutFirstYearPct = caData.summary.withoutFirstYear?.percentage ?? null;

    const ugOverallStrength = ugWithoutFirstYearStrength + shStrength;
    const ugOverallPassed = ugWithoutFirstYearPassed + shPassed;
    const ugOverallPct = caData.summary.ugOverall?.percentage ?? null;

    const pgStrength = caData.summary?.pgSummary?.strength > 0
      ? caData.summary.pgSummary.strength
      : (pgStudentsCount || 0);
    const pgPassed = caData.summary?.pgSummary?.passed || 0;
    const pgMarksEntered = Boolean(caData.summary?.pgSummary?.marksStatus === 'Completed' || pgPassed > 0);

    const totalCollegeStrength = caData.summary.collegeOverall?.strength || (ugOverallStrength + pgStrength);
    const totalCollegePassed = caData.summary.collegeOverall?.passed || (ugOverallPassed + pgPassed);
    const totalCollegePct = caData.summary.collegeOverall?.percentage ?? null;

    return {
      withoutFirstYear: {
        strength: ugWithoutFirstYearStrength,
        passed: ugWithoutFirstYearPassed,
        percentage: ugWithoutFirstYearPct
      },
      firstYear: {
        strength: shStrength,
        passed: shPassed,
        percentage: shPct
      },
      ugOverall: {
        strength: ugOverallStrength,
        passed: ugOverallPassed,
        percentage: ugOverallPct
      },
      collegeOverall: {
        strength: totalCollegeStrength,
        totalCollegeEnrollment: caData.summary.collegeOverall?.totalCollegeEnrollment || 1249,
        passed: totalCollegePassed,
        percentage: totalCollegePct,
        pgAwaitingMarks: !pgMarksEntered || totalCollegePct === null
      },
      pgSummary: {
        strength: pgStrength,
        passed: pgPassed,
        marksStatus: caData.summary?.pgSummary?.marksStatus || 'Not Started',
        resultStatus: caData.summary?.pgSummary?.resultStatus || 'Awaiting Marks',
        percentage: caData.summary?.pgSummary?.percentage || null
      }
    };
  }, [caData, sanitizedCaDepartments, pgStudentsCount]);

  // Derive robust, accurate PG programme statistics from backend data with dynamic fallback
  const sanitizedPgProgrammes = useMemo(() => {
    // Group classesList by PG Programme for accurate fallback and detailed semester views
    const pgClassesByCode = {};
    (classesList || []).forEach(c => {
      const prog = getPGProgrammeByClass(c);
      if (prog) {
        if (!pgClassesByCode[prog.code]) pgClassesByCode[prog.code] = [];
        pgClassesByCode[prog.code].push(c);
      }
    });

    return PG_PROGRAMMES.map(baseProg => {
      const backendProg = (caData?.pgProgrammes || []).find(p => p.programmeCode === baseProg.code);
      const classesForProg = pgClassesByCode[baseProg.code] || [];

      // Primary source of truth is actual student records / enrolled count; if backend returns 0 or missing, fall back to class list count
      const classListStrength = classesForProg.reduce((sum, c) => sum + (parseInt(c.student_count, 10) || 0), 0);
      const progStrength = (backendProg && backendProg.progStrength > 0)
        ? backendProg.progStrength
        : classListStrength;

      // Construct Year I and Year II
      const allYears = ['I', 'II'].map(yLabel => {
        const backendYear = backendProg?.years?.find(y => y.yearLabel === yLabel);
        const yClasses = classesForProg.filter(c =>
          String(c.year_label || '').toUpperCase() === yLabel ||
          (yLabel === 'I' && (c.semester == 1 || c.semester == 2)) ||
          (yLabel === 'II' && (c.semester == 3 || c.semester == 4))
        );
        const yStrength = (backendYear && backendYear.strength > 0)
          ? backendYear.strength
          : yClasses.reduce((sum, c) => sum + (parseInt(c.student_count, 10) || 0), 0);

        // Merge classes from backend and/or classesList
        const combinedClasses = (backendYear?.classes && backendYear.classes.length > 0)
          ? backendYear.classes
          : yClasses.map(c => ({
            id: c.id,
            name: c.name,
            semester: c.semester,
            year_label: c.year_label,
            student_count: parseInt(c.student_count, 10) || 0
          }));

        const hasMarks = backendYear?.percentage !== null && backendYear?.percentage !== undefined;
        const isBatchActive = yStrength > 0 || combinedClasses.length > 0;
        const marksStatus = !isBatchActive
          ? 'No Active Batch'
          : (backendYear?.marksStatus || (hasMarks ? 'Completed' : 'Marks Entry: Not Started'));
        const resultStatus = !isBatchActive
          ? 'Future Batch'
          : (backendYear?.resultStatus || (hasMarks ? 'Published' : 'Awaiting Marks'));

        return {
          year: yLabel === 'I' ? 'Year I' : 'Year II',
          yearLabel: yLabel,
          strength: yStrength,
          hasActiveClasses: isBatchActive,
          passed: hasMarks ? (backendYear?.passed || 0) : 0,
          percentage: hasMarks ? backendYear?.percentage : null,
          marksStatus,
          resultStatus,
          classes: combinedClasses
        };
      });

      // Filter: Show only active cohorts. If zero cohorts exist across all years, show Year I as inactive
      const activeYears = allYears.filter(yr => yr.hasActiveClasses);
      const years = activeYears.length > 0 ? activeYears : [allYears[0]];

      let batchStatus = 'No Active Batch';
      if (activeYears.length === 2) {
        batchStatus = 'Active: I & II Year';
      } else if (activeYears.length === 1) {
        const yr = activeYears[0];
        const semList = yr.classes.map(c => `Sem ${c.semester}`).filter(Boolean);
        const semStr = semList.length > 0 ? ` (${[...new Set(semList)].join(', ')})` : '';
        batchStatus = `Active: ${yr.yearLabel} Year${semStr}`;
      }

      return {
        programmeCode: baseProg.code,
        programmeName: baseProg.name,
        shortName: baseProg.shortName,
        owningDepartment: baseProg.owningDepartment,
        degreeTitle: baseProg.degreeTitle || 'M.E.',
        regulation: baseProg.regulation || '2025',
        years,
        progStrength,
        progPassed: backendProg?.progPassed || 0,
        batchStatus: backendProg?.batchStatus || batchStatus,
        marksStatus: progStrength === 0 ? 'No Active Batch' : (backendProg?.marksStatus || 'Marks Entry: Not Started'),
        resultStatus: progStrength === 0 ? 'Future Batch' : (backendProg?.resultStatus || 'Awaiting Marks'),
        progOverallPct: backendProg?.progOverallPct || null
      };
    });
  }, [caData, classesList]);

  const classResults = useMemo(() => {
    return Array.isArray(caData?.classResults) ? caData.classResults : [];
  }, [caData]);

  const { ugClassResults, pgClassResults, institutionalTotals } = useMemo(() => {
    const ug = classResults.filter(c => !c.isPG);
    const pg = classResults.filter(c => c.isPG);
    const totalOverall = classResults.reduce((s, c) => s + (parseInt(c.overallCount, 10) || 0), 0);
    const totalPass = classResults.reduce((s, c) => s + (parseInt(c.passCount, 10) || 0), 0);
    const totalFail = classResults.reduce((s, c) => s + (parseInt(c.failCount, 10) || 0), 0);
    const totalPassPercentage = totalOverall > 0 ? ((totalPass / totalOverall) * 100).toFixed(2) : '0.00';
    return {
      ugClassResults: ug,
      pgClassResults: pg,
      institutionalTotals: {
        overallCount: totalOverall,
        passCount: totalPass,
        failCount: totalFail,
        passPercentage: totalPassPercentage
      }
    };
  }, [classResults]);

  const handleDownloadCAPDF = async () => {
    if (!caData) return;
    try {
      await generateContinuousAssessmentAnalysisPDF({
        caData: {
          ...caData,
          departments: sanitizedCaDepartments,
          pgProgrammes: sanitizedPgProgrammes,
          summary: sanitizedSummary || caData.summary
        },
        sessionLabel: caMode,
        user
      });
    } catch (err) {
      alert('Failed to generate CA report: ' + err.message);
    }
  };

  const handleExportCACSV = () => {
    if (!caData || !classResults.length) return;
    const isCA2 = caMode === 'internal2';
    let csv = `NADAR SARASWATHI COLLEGE OF ENGINEERING AND TECHNOLOGY\n`;
    csv += `VADAPUDUPATTI, THENI - 625 531\n`;
    csv += `CONTINUOUS ASSESSMENT - ${isCA2 ? '2' : '1'} CLASS-WISE RESULT ANALYSIS\n\n`;
    csv += `Class / Programme,Department,Regulation,Year,Semester,Overall Count,Pass Count,Fail Count,Pass Percentage\n`;

    classResults.forEach((r) => {
      const prog = `"${(r.programme || r.className || '').replace(/"/g, '""')}"`;
      const dept = `"${(r.department || '').replace(/"/g, '""')}"`;
      const reg = `"R${r.regulation}"`;
      const yr = `"${r.year}"`;
      const sem = `"Sem ${r.semester}"`;
      const passPct = r.status === 'Session Not Started' ? '"Session Not Started"' : `"${r.passPercentage}%"`;
      csv += `${prog},${dept},${reg},${yr},${sem},${r.overallCount},${r.passCount},${r.failCount},${passPct}\n`;
    });

    const tot = institutionalTotals;
    csv += `"Institutional Overall Performance",,,,,"${tot.overallCount}","${tot.passCount}","${tot.failCount}","${tot.passPercentage}%"\n`;

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `NSCET_Class_Wise_Continuous_Assessment_${isCA2 ? '2' : '1'}_Analysis.csv`;
    link.click();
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

const barData = departmentStats
  .filter(dept => {
    const dName = (dept.department || '').toLowerCase();
    return !dName.includes('science') && !dName.includes('humanities') && !dName.includes('first year');
  })
  .map(dept => ({
    name: DEPT_SHORT_NAMES[dept.department] || dept.department.replace('Engineering', 'Engg'),
    fullName: dept.department,
    avgScore: parseFloat(dept.avgScore) || 0
  }));

return (
  <div className={styles.principalContainer}>
    {/* Redesigned Published Result Analysis & HOD Declaration Monitor (Shared Principal & VP) */}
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
          <h2>{(caData?.summary?.pgSummary?.strength > 0 ? caData.summary.pgSummary.strength : (pgStudentsCount || 0))}</h2>
        </div>
      </div>
    </div>

    {/* Charts Section */}
    <div className={styles.chartsWrapper}>
      <div className={styles.chartCard}>
        <div className={styles.chartHeader}>
          <TrendingUp size={20} className={styles.chartIcon} />
          <div>
            <h3>Department Performance (Avg Score)</h3>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Continuous assessment averages by department
            </p>
          </div>
        </div>
        <div className={styles.chartBody}>
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={barData} margin={{ top: 20, right: 20, left: -20, bottom: 25 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-light)" />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11, fill: 'var(--text-secondary)', fontWeight: 600 }}
                axisLine={false}
                tickLine={false}
                interval={0}
                angle={-25}
                textAnchor="end"
              />
              <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} />
              <Tooltip
                cursor={{ fill: 'var(--surface-hover)' }}
                contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                formatter={(val, name, item) => [`${val}%`, item?.payload?.fullName || 'Avg Score']}
              />
              <Bar dataKey="avgScore" fill="#800000" radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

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
