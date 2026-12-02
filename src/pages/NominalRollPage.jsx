import { useState, useEffect, useMemo } from 'react';
import { Users, Download, FileSpreadsheet, Search, RefreshCw, Building2, GraduationCap } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import ExcelJS from 'exceljs';
import { studentsAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function NominalRollPage() {
  const { user } = useAuth();
  const role = String(user?.role || '').toLowerCase();
  const isPrivileged = ['admin', 'principal', 'vice_principal'].includes(role);
  const isAllowed = isPrivileged || role === 'hod';

  const [tab, setTab] = useState(isPrivileged ? 'all' : 'ug');
  const [userSelectedTab, setUserSelectedTab] = useState(false);
  const [academicYear, setAcademicYear] = useState('all');
  const [level, setLevel] = useState('all');
  const [department, setDepartment] = useState('all');
  const [programme, setProgramme] = useState('all');
  const [yearLabel, setYearLabel] = useState('all');
  const [semester, setSemester] = useState('all');
  const [classId, setClassId] = useState('all');
  const [search, setSearch] = useState('');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadNominalRoll = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await studentsAPI.getNominalRoll({
        academicYear,
        level,
        department: isPrivileged ? department : 'all',
        programme,
        yearLabel,
        semester,
        classId,
        search
      });
      setData(res);
    } catch (err) {
      setData(null);
      setError(err.message || 'Failed to load nominal roll details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isPrivileged && !userSelectedTab && tab !== 'all') {
      setTab('all');
    }
  }, [isPrivileged, userSelectedTab, tab]);

  useEffect(() => {
    if (isAllowed) {
      loadNominalRoll();
    }
  }, [isAllowed, academicYear, level, department, programme, yearLabel, semester, classId]);

  const activeStudents = useMemo(() => {
    if (!data) return [];
    if (tab === 'ug') return data.ugNominalRoll || [];
    if (tab === 'pg') return data.pgNominalRoll || [];
    return data.students || [];
  }, [data, tab]);

  const displayedStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return activeStudents;
    return activeStudents.filter(s =>
      (s.name || '').toLowerCase().includes(q) ||
      (s.registerNumber || '').toLowerCase().includes(q)
    );
  }, [activeStudents, search]);

  const exportStrengthSummary = useMemo(() => {
    const groupCount = (keyFn) => {
      const counts = new Map();
      displayedStudents.forEach(student => {
        const label = keyFn(student);
        counts.set(label, (counts.get(label) || 0) + 1);
      });
      return Array.from(counts.entries()).map(([label, count]) => ({ label, count }));
    };

    return {
      total: displayedStudents.length,
      byDepartment: groupCount(s => s.department || 'Unassigned'),
      byProgramme: groupCount(s => s.programme || 'Unassigned'),
      byYear: groupCount(s => `${s.isPG ? 'PG ' : 'UG '}Year ${s.yearOfStudy || '?'}`),
      byClass: groupCount(s => s.className || s.classId || 'Unassigned')
    };
  }, [displayedStudents]);

  const handleDownloadPDF = () => {
    if (!data) return;
    const doc = new jsPDF('l', 'mm', 'a4');
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('NADAR SARASWATHI COLLEGE OF ENGINEERING & TECHNOLOGY - NOMINAL ROLL DETAILS', 14, 15);
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    const scopeLabel = isPrivileged ? 'College-Wide (Principal / VP)' : `Department: ${data.authorizedDepartment || user?.department}`;
    doc.text(`${scopeLabel} | Total Students: ${displayedStudents.length} | Generated: ${new Date().toLocaleString()}`, 14, 22);

    autoTable(doc, {
      startY: 27,
      head: [['S.No', 'Register Number', 'Student Name', 'Gender', 'Department', 'Programme', 'Regulation', 'Year', 'Semester']],
      body: displayedStudents.map((s, idx) => [
        s.sNo ?? (idx + 1),
        s.registerNumber || '—',
        s.name,
        s.gender || 'Not Available',
        s.department,
        s.programme,
        s.regulation ? `R${s.regulation}` : '—',
        s.yearOfStudy || '—',
        s.semester || '—'
      ]),
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [128, 0, 0], textColor: [255, 255, 255], fontStyle: 'bold' }
    });

    doc.addPage();
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('Nominal Roll Strength Summary', 14, 15);
    autoTable(doc, {
      startY: 22,
      head: [['Category / Group', 'Student Strength']],
      body: [
        ...exportStrengthSummary.byDepartment.map(r => [`Department: ${r.label}`, r.count]),
        ...exportStrengthSummary.byProgramme.map(r => [`Programme: ${r.label}`, r.count]),
        ...exportStrengthSummary.byYear.map(r => [r.label, r.count]),
        ['Total Strength', exportStrengthSummary.total]
      ],
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [128, 0, 0], textColor: [255, 255, 255] }
    });

    doc.save(`MarkHub_Nominal_Roll_${tab}.pdf`);
  };

  const handleExportExcel = async () => {
    if (!data) return;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Nominal Roll');
    ws.addRow(['S.No', 'Register Number', 'Student Name', 'Gender', 'Department', 'Programme', 'Regulation', 'Year', 'Semester']);
    ws.getRow(1).font = { bold: true };
    displayedStudents.forEach((s, idx) => {
      ws.addRow([
        s.sNo ?? (idx + 1),
        s.registerNumber || '',
        s.name,
        s.gender || 'Not Available',
        s.department,
        s.programme,
        s.regulation ? `R${s.regulation}` : '',
        s.yearOfStudy || '',
        s.semester || ''
      ]);
    });

    const wsSum = wb.addWorksheet('Strength Summary');
    wsSum.addRow(['Group', 'Label', 'Strength']);
    wsSum.getRow(1).font = { bold: true };
    exportStrengthSummary.byDepartment.forEach(r => wsSum.addRow(['Department', r.label, r.count]));
    exportStrengthSummary.byProgramme.forEach(r => wsSum.addRow(['Programme', r.label, r.count]));
    exportStrengthSummary.byYear.forEach(r => wsSum.addRow(['Year', r.label, r.count]));
    exportStrengthSummary.byClass.forEach(r => wsSum.addRow(['Class', r.label, r.count]));
    wsSum.addRow(['Overall', 'Total', exportStrengthSummary.total]);

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MarkHub_Nominal_Roll_${tab}.xlsx`;
    a.click();
  };

  if (!isAllowed) {
    return (
      <div style={{ padding: '32px', textAlign: 'center', color: '#991B1B', fontWeight: 600 }}>
        Access restricted: Nominal Roll Details is available only to Principal, Vice Principal, Admin, and HODs.
      </div>
    );
  }

  const opts = data?.filterOptions || {};
  const sum = data?.strengthSummary || {};
  const tabs = isPrivileged
    ? [
        { id: 'all', label: `College Overall (${sum.total ?? 0})` },
        { id: 'ug', label: `UG Nominal Roll (${sum.ugTotal ?? 0})` },
        { id: 'pg', label: `PG Nominal Roll (${sum.pgTotal ?? 0})` },
        { id: 'summary', label: 'Strength Summary' }
      ]
    : [
        { id: 'ug', label: `UG Nominal Roll (${sum.ugTotal ?? 0})` },
        { id: 'pg', label: `PG Nominal Roll (${sum.pgTotal ?? 0})` },
        { id: 'summary', label: 'Strength Summary' }
      ];

  return (
    <div style={{ padding: '20px', maxWidth: '1400px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Users size={22} color="#800000" /> Nominal Roll Details
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            {isPrivileged
              ? 'Institution-Wide Nominal Roll (UG & PG)'
              : `Department-Scoped Nominal Roll: ${data?.authorizedDepartment || user?.department}`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" onClick={handleDownloadPDF} disabled={displayedStudents.length === 0} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#800000', color: '#fff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}>
            <Download size={14} /> Download PDF
          </button>
          <button type="button" onClick={handleExportExcel} disabled={displayedStudents.length === 0} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--border-solid)', background: 'var(--surface)', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}>
            <FileSpreadsheet size={14} color="#059669" /> Export Excel
          </button>
          <button type="button" onClick={loadNominalRoll} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', background: 'var(--surface)', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', marginBottom: '14px', padding: '12px', background: 'var(--surface)', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
        <select value={academicYear} onChange={e => setAcademicYear(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
          <option value="all">All Academic Years</option>
          {(opts.academicYears || []).map(ay => <option key={ay} value={ay}>{ay}</option>)}
        </select>
        <select value={level} onChange={e => setLevel(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
          <option value="all">UG &amp; PG</option>
          <option value="ug">UG Only</option>
          <option value="pg">PG Only</option>
        </select>
        {isPrivileged ? (
          <select value={department} onChange={e => setDepartment(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
            <option value="all">All Departments</option>
            {(opts.departments || []).map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        ) : (
          <input readOnly value={data?.authorizedDepartment || user?.department || ''} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem', background: 'var(--bg)', fontWeight: 600 }} />
        )}
        <select value={programme} onChange={e => setProgramme(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
          <option value="all">All Programmes</option>
          {(opts.programmes || []).map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <select value={yearLabel} onChange={e => setYearLabel(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
          <option value="all">All Years</option>
          {(opts.years || []).map(y => <option key={y} value={y}>Year {y}</option>)}
        </select>
        <select value={semester} onChange={e => setSemester(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
          <option value="all">All Semesters</option>
          {(opts.semesters || []).map(s => <option key={s} value={s}>Sem {s}</option>)}
        </select>
        <select value={classId} onChange={e => setClassId(e.target.value)} style={{ padding: '7px', borderRadius: '6px', border: '1px solid var(--border-solid)', fontSize: '0.8rem' }}>
          <option value="all">All Classes / Sections</option>
          {(data?.classes || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--border-solid)', borderRadius: '6px', padding: '0 8px', background: 'var(--bg)' }}>
          <Search size={14} color="#6B7280" />
          <input
            type="text"
            placeholder="Name / Register Number"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ border: 'none', background: 'transparent', padding: '7px 6px', width: '100%', fontSize: '0.8rem', outline: 'none' }}
          />
        </div>
      </div>

      {error ? (
        <div style={{ padding: '16px 18px', background: '#FEE2E2', color: '#991B1B', borderRadius: '10px', border: '1px solid #FCA5A5', marginBottom: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <strong>Unable to load Nominal Roll Details:</strong> {error}
          </div>
          <button
            type="button"
            onClick={loadNominalRoll}
            style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #991B1B', background: '#fff', color: '#991B1B', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div style={{ padding: '32px', textAlign: 'center', background: 'var(--surface)', borderRadius: '12px' }}>Loading nominal roll...</div>
      ) : (
        <>
          {/* Tabs */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
            {tabs.map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setUserSelectedTab(true);
                }}
                style={{
                  padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--border-solid)', cursor: 'pointer',
                  fontWeight: 700, fontSize: '0.82rem',
                  background: tab === t.id ? '#800000' : 'var(--surface)',
                  color: tab === t.id ? '#fff' : 'var(--text-primary)'
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {data?.diagnostics?.unmatchedClassCount > 0 && (
            <div style={{ padding: '10px 14px', background: '#FEF3C7', color: '#92400E', borderRadius: '8px', marginBottom: '12px', fontSize: '0.82rem', fontWeight: 600 }}>
              Diagnostic Notice: {data.diagnostics.unmatchedClassCount} student record(s) have unmatched class IDs ({(data.diagnostics.unmatchedClassIds || []).join(', ')}) and could not be mapped to a class.
            </div>
          )}

          {tab === 'summary' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
                <h4 style={{ margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: '6px' }}><Building2 size={16} /> By Department</h4>
                {(sum.byDepartment || []).map(r => <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border-solid)', fontSize: '0.83rem' }}><span>{r.label}</span><strong>{r.count}</strong></div>)}
              </div>
              <div style={{ background: 'var(--surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
                <h4 style={{ margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: '6px' }}><GraduationCap size={16} /> By Programme</h4>
                {(sum.byProgramme || []).map(r => <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border-solid)', fontSize: '0.83rem' }}><span>{r.label}</span><strong>{r.count}</strong></div>)}
              </div>
              <div style={{ background: 'var(--surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
                <h4 style={{ margin: '0 0 10px' }}>By Year &amp; Class</h4>
                {(sum.byYear || []).map(r => <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border-solid)', fontSize: '0.83rem' }}><span>{r.label}</span><strong>{r.count}</strong></div>)}
              </div>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'var(--surface)', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.81rem' }}>
                <thead>
                  <tr style={{ background: '#800000', color: '#fff', textAlign: 'left' }}>
                    <th style={{ padding: '9px 10px' }}>S.No</th>
                    <th style={{ padding: '9px 10px' }}>Register Number</th>
                    <th style={{ padding: '9px 10px' }}>Student Name</th>
                    <th style={{ padding: '9px 10px' }}>Gender</th>
                    <th style={{ padding: '9px 10px' }}>Department</th>
                    <th style={{ padding: '9px 10px' }}>Programme</th>
                    <th style={{ padding: '9px 10px' }}>Regulation</th>
                    <th style={{ padding: '9px 10px' }}>Year</th>
                    <th style={{ padding: '9px 10px' }}>Semester</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedStudents.length === 0 ? (
                    <tr><td colSpan={9} style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>No matching student records found.</td></tr>
                  ) : displayedStudents.map((s, idx) => (
                    <tr key={`${s.classId}-${s.id}-${idx}`} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                      <td style={{ padding: '8px 10px' }}>{s.sNo ?? (idx + 1)}</td>
                      <td style={{ padding: '8px 10px', fontWeight: 600 }}>{s.registerNumber || '—'}</td>
                      <td style={{ padding: '8px 10px', fontWeight: 600 }}>{s.name}</td>
                      <td style={{ padding: '8px 10px' }}>{s.gender || 'Not Available'}</td>
                      <td style={{ padding: '8px 10px' }}>{s.department}</td>
                      <td style={{ padding: '8px 10px' }}>{s.programme}</td>
                      <td style={{ padding: '8px 10px' }}>{s.regulation ? `R${s.regulation}` : '—'}</td>
                      <td style={{ padding: '8px 10px' }}>{s.yearOfStudy || '—'}</td>
                      <td style={{ padding: '8px 10px' }}>{s.semester || '—'}</td>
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
