import { useState, useEffect, useMemo } from 'react';
import {
  CheckCircle2, Clock, AlertTriangle, ShieldCheck, History, Eye, Filter, RefreshCw, X
} from 'lucide-react';
import { declarationsAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

const STATUS_BADGES = {
  NOT_ELIGIBLE: { label: 'Not Eligible', bg: '#F3F4F6', color: '#4B5563' },
  MARK_ENTRY_INCOMPLETE: { label: 'Mark Entry Incomplete', bg: '#FEF3C7', color: '#92400E' },
  READY_FOR_DECLARATION: { label: 'Ready for Declaration', bg: '#DBEAFE', color: '#1E40AF' },
  PUBLISHED: { label: 'Published', bg: '#D1FAE5', color: '#065F46' },
  REDECLARATION_REQUIRED: { label: 'Requires Re-declaration', bg: '#FEE2E2', color: '#991B1B' }
};

export default function HodResultDeclarationPage() {
  const { user } = useAuth();
  const [sessionLabel, setSessionLabel] = useState('internal1');
  const [regulation, setRegulation] = useState('all');
  const [items, setItems] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLogs, setHistoryLogs] = useState([]);

  const loadSubjects = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await declarationsAPI.getEligibleSubjects(sessionLabel, regulation);
      setItems(Array.isArray(res?.items) ? res.items : []);
      setSelectedKeys(new Set());
    } catch (err) {
      setError(err.message || 'Failed to load subjects for declaration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user?.role === 'hod') {
      loadSubjects();
    }
  }, [user, sessionLabel, regulation]);

  const declarableItems = useMemo(
    () => items.filter(i => i.declarationStatus === 'READY_FOR_DECLARATION' || i.declarationStatus === 'REDECLARATION_REQUIRED'),
    [items]
  );

  const selectedItems = useMemo(
    () => items.filter(i => selectedKeys.has(`${i.subjectId}::${i.classId}`)),
    [items, selectedKeys]
  );

  const toggleItem = (key) => {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelectedKeys(next);
  };

  const selectAllReady = () => {
    setSelectedKeys(new Set(declarableItems.map(i => `${i.subjectId}::${i.classId}`)));
  };

  const clearSelection = () => setSelectedKeys(new Set());

  const handleApprove = async () => {
    if (selectedItems.length === 0) return;
    setSubmitting(true);
    try {
      await declarationsAPI.approve({
        sessionLabel,
        items: selectedItems.map(i => ({ subjectId: i.subjectId, classId: i.classId })),
        remarks
      });
      setPreviewOpen(false);
      setRemarks('');
      await loadSubjects();
    } catch (err) {
      alert(err.message || 'Failed to approve declaration.');
    } finally {
      setSubmitting(false);
    }
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    try {
      const res = await declarationsAPI.getHistory({ sessionLabel });
      setHistoryLogs(Array.isArray(res?.logs) ? res.logs : []);
    } catch {
      setHistoryLogs([]);
    }
  };

  if (user?.role !== 'hod') {
    return (
      <div style={{ padding: '32px', textAlign: 'center', color: '#991B1B', fontWeight: 600 }}>
        Access restricted: Only authorized Heads of Department (HOD) may access Result Declaration.
      </div>
    );
  }

  return (
    <div style={{ padding: '20px', maxWidth: '1320px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '18px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={22} color="#800000" /> Result Declaration &amp; Publication
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            Department: <strong>{user?.department}</strong> · Only locked, eligible subjects can be declared for Principal &amp; Vice Principal dashboards.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-solid)' }}>
            {['internal1', 'internal2'].map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setSessionLabel(mode)}
                style={{
                  padding: '7px 14px', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '0.82rem',
                  background: sessionLabel === mode ? '#800000' : 'var(--surface)',
                  color: sessionLabel === mode ? '#fff' : 'var(--text-primary)'
                }}
              >
                {mode === 'internal1' ? 'IA1' : 'IA2'}
              </button>
            ))}
          </div>
          <select
            value={regulation}
            onChange={e => setRegulation(e.target.value)}
            style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', fontWeight: 600, fontSize: '0.82rem' }}
          >
            <option value="all">All Regulations</option>
            <option value="2021">R-2021</option>
            <option value="2025">R-2025</option>
          </select>
          <button type="button" onClick={openHistory} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', background: 'var(--surface)', cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem' }}>
            <History size={14} /> Audit History
          </button>
          <button type="button" onClick={loadSubjects} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border-solid)', background: 'var(--surface)', cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem' }}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px', padding: '12px 16px', background: 'var(--surface)', borderRadius: '10px', border: '1px solid var(--border-solid)' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.82rem' }}>
          <Filter size={14} />
          <span>Total: <strong>{items.length}</strong></span>
          <span>· Declarable: <strong>{declarableItems.length}</strong></span>
          <span>· Selected: <strong>{selectedItems.length}</strong></span>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={selectAllReady} disabled={declarableItems.length === 0} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid var(--border-solid)', background: 'var(--bg)', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600 }}>
            Select All Ready ({declarableItems.length})
          </button>
          <button type="button" onClick={clearSelection} disabled={selectedItems.length === 0} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid var(--border-solid)', background: 'var(--bg)', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600 }}>
            Clear
          </button>
          <button
            type="button"
            disabled={selectedItems.length === 0}
            onClick={() => setPreviewOpen(true)}
            style={{
              display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 16px', borderRadius: '8px', border: 'none',
              background: selectedItems.length > 0 ? '#800000' : '#9CA3AF', color: '#fff',
              cursor: selectedItems.length > 0 ? 'pointer' : 'not-allowed', fontWeight: 700, fontSize: '0.82rem'
            }}
          >
            <Eye size={14} /> Review &amp; Publish ({selectedItems.length})
          </button>
        </div>
      </div>

      {error && <div style={{ padding: '12px', background: '#FEE2E2', color: '#991B1B', borderRadius: '8px', marginBottom: '12px' }}>{error}</div>}

      <div style={{ overflowX: 'auto', background: 'var(--surface)', borderRadius: '12px', border: '1px solid var(--border-solid)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border-solid)', textAlign: 'left' }}>
              <th style={{ padding: '10px 12px' }}>Select</th>
              <th style={{ padding: '10px 12px' }}>Subject</th>
              <th style={{ padding: '10px 12px' }}>Class / Year</th>
              <th style={{ padding: '10px 12px' }}>Reg / Type</th>
              <th style={{ padding: '10px 12px' }}>Faculty</th>
              <th style={{ padding: '10px 12px' }}>Session</th>
              <th style={{ padding: '10px 12px' }}>Preview (Pass / Enrolled)</th>
              <th style={{ padding: '10px 12px' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} style={{ padding: '24px', textAlign: 'center' }}>Loading subjects...</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={8} style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>No subjects found for this filter.</td></tr>
            ) : items.map(item => {
              const key = `${item.subjectId}::${item.classId}`;
              const canSelect = item.declarationStatus === 'READY_FOR_DECLARATION' || item.declarationStatus === 'REDECLARATION_REQUIRED';
              const badge = STATUS_BADGES[item.declarationStatus] || STATUS_BADGES.NOT_ELIGIBLE;
              return (
                <tr key={key} style={{ borderBottom: '1px solid var(--border-solid)' }}>
                  <td style={{ padding: '10px 12px' }}>
                    <input type="checkbox" disabled={!canSelect} checked={selectedKeys.has(key)} onChange={() => toggleItem(key)} />
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ fontWeight: 700 }}>{item.subjectCode}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{item.subjectName}</div>
                  </td>
                  <td style={{ padding: '10px 12px' }}>{item.className} ({item.yearLabel || '—'})</td>
                  <td style={{ padding: '10px 12px' }}>R{item.regulation} · {item.subjectType}</td>
                  <td style={{ padding: '10px 12px' }}>{item.facultyName}</td>
                  <td style={{ padding: '10px 12px', textTransform: 'capitalize' }}>{item.sessionStatus}</td>
                  <td style={{ padding: '10px 12px' }}>
                    {item.livePreview ? `${item.livePreview.passedCount}/${item.livePreview.enrolledCount} (${item.livePreview.passPercentage ?? 0}%)` : `0/${item.enrolledCount}`}
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, background: badge.bg, color: badge.color }}>
                      {badge.label}{item.snapshotVersion > 0 ? ` (v${item.snapshotVersion})` : ''}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {previewOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }}>
          <div style={{ background: '#fff', borderRadius: '12px', maxWidth: '720px', width: '100%', padding: '20px', maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0 }}>Confirm {sessionLabel === 'internal1' ? 'IA1' : 'IA2'} Result Declaration</h3>
              <button type="button" onClick={() => setPreviewOpen(false)} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <p style={{ fontSize: '0.85rem', color: '#4B5563' }}>
              Approving will immediately publish these {selectedItems.length} locked subject(s) to the Principal &amp; Vice Principal dashboards:
            </p>
            <ul style={{ fontSize: '0.84rem', paddingLeft: '18px' }}>
              {selectedItems.map(i => (
                <li key={`${i.subjectId}::${i.classId}`} style={{ marginBottom: '4px' }}>
                  <strong>{i.subjectCode}</strong> — {i.subjectName} ({i.className}, R{i.regulation}):{' '}
                  {i.livePreview ? `${i.livePreview.passedCount}/${i.livePreview.enrolledCount} passed (${i.livePreview.passPercentage}%)` : 'Ready'}
                </li>
              ))}
            </ul>
            <textarea
              placeholder="Optional declaration remarks..."
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              rows={2}
              style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #D1D5DB', marginBottom: '12px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={() => setPreviewOpen(false)} style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #D1D5DB', background: '#fff', cursor: 'pointer' }}>Cancel</button>
              <button type="button" onClick={handleApprove} disabled={submitting} style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#800000', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
                {submitting ? 'Publishing...' : 'Approve & Publish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {historyOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }}>
          <div style={{ background: '#fff', borderRadius: '12px', maxWidth: '800px', width: '100%', padding: '20px', maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0 }}>Declaration Audit History</h3>
              <button type="button" onClick={() => setHistoryOpen(false)} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            {historyLogs.length === 0 ? (
              <p style={{ color: '#6B7280' }}>No declaration audit records found.</p>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #E5E7EB', textAlign: 'left' }}>
                    <th style={{ padding: '6px' }}>Time</th>
                    <th style={{ padding: '6px' }}>Subject</th>
                    <th style={{ padding: '6px' }}>Actor</th>
                    <th style={{ padding: '6px' }}>Transition</th>
                    <th style={{ padding: '6px' }}>Version</th>
                    <th style={{ padding: '6px' }}>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {historyLogs.map(log => (
                    <tr key={log.id} style={{ borderBottom: '1px solid #F3F4F6' }}>
                      <td style={{ padding: '6px' }}>{new Date(log.created_at).toLocaleString()}</td>
                      <td style={{ padding: '6px' }}>{log.subject_code || log.subject_id} ({log.class_name || log.class_id})</td>
                      <td style={{ padding: '6px' }}>{log.actor_name}</td>
                      <td style={{ padding: '6px' }}>{log.previous_status} → <strong>{log.new_status}</strong></td>
                      <td style={{ padding: '6px' }}>v{log.snapshot_version}</td>
                      <td style={{ padding: '6px' }}>{log.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
