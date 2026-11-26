import React, { useEffect, useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';

/* ─── helpers ───────────────────────────────────────────────────── */
const ROLE_COLORS = {
  admin:      { bg: 'rgba(239,68,68,0.15)',   border: 'rgba(239,68,68,0.4)',   color: 'var(--accent-danger)' },
  teacher:    { bg: 'rgba(16,185,129,0.12)',  border: 'rgba(16,185,129,0.4)',  color: 'var(--accent-success)' },
  researcher: { bg: 'rgba(59,130,246,0.12)',  border: 'rgba(59,130,246,0.4)',  color: 'var(--accent-primary)' },
  student:    { bg: 'rgba(245,158,11,0.12)',  border: 'rgba(245,158,11,0.4)',  color: 'var(--accent-warning)' },
};

function RoleBadge({ role }) {
  const c = ROLE_COLORS[role] || ROLE_COLORS.teacher;
  return (
    <span style={{
      background: c.bg, border: `1px solid ${c.border}`, color: c.color,
      borderRadius: 999, padding: '2px 10px', fontSize: 11, fontWeight: 700,
      letterSpacing: '0.05em', textTransform: 'uppercase',
    }}>{role}</span>
  );
}

function StatCard({ icon, label, value, color = 'var(--accent-primary)' }) {
  return (
    <div style={{
      background: 'var(--bg-card)', border: '1px solid var(--border)',
      borderRadius: 'var(--radius-md)', padding: '20px 24px',
      display: 'flex', alignItems: 'center', gap: 16,
    }}>
      <div style={{
        width: 48, height: 48, borderRadius: 12,
        background: `${color}20`, display: 'flex', alignItems: 'center',
        justifyContent: 'center', fontSize: 22, flexShrink: 0,
      }}>{icon}</div>
      <div>
        <div style={{ fontSize: 24, fontWeight: 800, color }}>{value}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 1 }}>{label}</div>
      </div>
    </div>
  );
}

/* ─── Admin Panel ───────────────────────────────────────────────── */
export default function AdminPanel() {
  const { profile } = useAuth();

  const [users, setUsers]           = useState([]);
  const [sessions, setSessions]     = useState([]);
  const [alerts, setAlerts]         = useState([]);
  const [models, setModels]         = useState([]);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState('');
  const [savingId, setSavingId]     = useState(null);
  const [activeTab, setActiveTab]   = useState('users'); // users | sessions | alerts | models

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [uRes, sRes, aRes, mRes] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('class_sessions').select('*, owner:profiles(full_name, email)').order('created_at', { ascending: false }).limit(50),
        supabase.from('behavior_alerts').select('*, owner:profiles(full_name, email)').order('event_time', { ascending: false }).limit(100),
        supabase.from('models').select('*').order('category').order('name'),
      ]);
      if (uRes.error) throw uRes.error;
      if (sRes.error) throw sRes.error;
      if (aRes.error) throw aRes.error;
      if (mRes.error) throw mRes.error;
      setUsers(uRes.data || []);
      setSessions(sRes.data || []);
      setAlerts(aRes.data || []);
      setModels(mRes.data || []);
    } catch (e) {
      setError(e.message || 'Failed to load admin data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  /* ── Update user role ── */
  async function updateRole(userId, role) {
    setSavingId(userId);
    const { error: err } = await supabase.from('profiles').update({ role }).eq('id', userId);
    if (err) alert('Error: ' + err.message);
    else setUsers(us => us.map(u => u.id === userId ? { ...u, role } : u));
    setSavingId(null);
  }

  /* ── Delete session (cascades to results, alerts, etc.) ── */
  async function deleteSession(id) {
    if (!window.confirm('Delete this session and all related data?')) return;
    const { error: err } = await supabase.from('class_sessions').delete().eq('id', id);
    if (err) alert('Error: ' + err.message);
    else setSessions(ss => ss.filter(s => s.id !== id));
  }

  /* ── Toggle model active ── */
  async function toggleModel(id, current) {
    const { error: err } = await supabase.from('models').update({ is_active: !current }).eq('id', id);
    if (err) alert('Error: ' + err.message);
    else setModels(ms => ms.map(m => m.id === id ? { ...m, is_active: !current } : m));
  }

  /* ── Acknowledge alert ── */
  async function ackAlert(id) {
    const { error: err } = await supabase.from('behavior_alerts')
      .update({ acknowledged: true, acknowledged_at: new Date().toISOString() })
      .eq('id', id);
    if (err) alert('Error: ' + err.message);
    else setAlerts(as => as.map(a => a.id === id ? { ...a, acknowledged: true } : a));
  }

  if (profile?.role !== 'admin') {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 16, padding: 60, textAlign: 'center',
      }}>
        <div style={{ fontSize: 48 }}>🔒</div>
        <div style={{ fontSize: 20, fontWeight: 700 }}>Admin Access Required</div>
        <div style={{ fontSize: 14, color: 'var(--text-muted)' }}>
          Your account role is <strong style={{ color: 'var(--accent-warning)' }}>{profile?.role || 'unknown'}</strong>.
          Ask an admin to upgrade your role.
        </div>
      </div>
    );
  }

  const counts = {
    total:      users.length,
    admins:     users.filter(u => u.role === 'admin').length,
    teachers:   users.filter(u => u.role === 'teacher').length,
    researchers:users.filter(u => u.role === 'researcher').length,
  };

  const TABS = [
    { id: 'users',    label: `👥 Users (${users.length})` },
    { id: 'sessions', label: `📋 Sessions (${sessions.length})` },
    { id: 'alerts',   label: `🔔 Alerts (${alerts.filter(a => !a.acknowledged).length} unread)` },
    { id: 'models',   label: `🤖 Models (${models.length})` },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* Header */}
      <div className="card fade-in" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800 }}>🛡️ Admin Panel</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
            Full system control — manage users, sessions, models, and alerts
          </div>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={loadData} disabled={loading}>
          {loading ? '⏳ Loading…' : '🔄 Refresh'}
        </button>
      </div>

      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          color: 'var(--accent-danger)', borderRadius: 'var(--radius-sm)',
          padding: '12px 16px', fontSize: 13,
        }}>⚠️ {error}</div>
      )}

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <StatCard icon="👥" label="Total Users" value={counts.total} color="var(--accent-primary)" />
        <StatCard icon="🛡️" label="Admins"      value={counts.admins}     color="var(--accent-danger)" />
        <StatCard icon="👨‍🏫" label="Teachers"   value={counts.teachers}   color="var(--accent-success)" />
        <StatCard icon="🔬" label="Researchers" value={counts.researchers} color="var(--accent-info)" />
      </div>

      {/* Tab nav */}
      <div style={{
        display: 'flex', gap: 4,
        background: 'var(--bg-card)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius-sm)', padding: 4,
      }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => setActiveTab(t.id)} style={{
            flex: 1, padding: '9px 0', borderRadius: 6, border: 'none', cursor: 'pointer',
            fontFamily: 'inherit', fontSize: 12, fontWeight: 600, transition: 'all 0.18s',
            background: activeTab === t.id ? 'var(--accent-primary)' : 'transparent',
            color: activeTab === t.id ? 'white' : 'var(--text-muted)',
          }}>{t.label}</button>
        ))}
      </div>

      {/* ── Users Tab ── */}
      {activeTab === 'users' && (
        <div className="card fade-in" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', fontSize: 13, fontWeight: 700 }}>
            User Management — change roles, view profiles
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--bg-700)' }}>
                  {['Name', 'Email', 'Role', 'Institution', 'Joined', 'Actions'].map(h => (
                    <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {users.map((u, i) => (
                  <tr key={u.id} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)', transition: 'background 0.15s' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-700)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <td style={{ padding: '12px 16px', fontWeight: 600 }}>{u.full_name || u.display_name || '—'}</td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-secondary)', fontSize: 12 }}>{u.email}</td>
                    <td style={{ padding: '12px 16px' }}><RoleBadge role={u.role} /></td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-secondary)', fontSize: 12 }}>{u.institution || '—'}</td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontSize: 11 }}>
                      {new Date(u.created_at).toLocaleDateString()}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <select
                        value={u.role}
                        disabled={savingId === u.id}
                        onChange={e => updateRole(u.id, e.target.value)}
                        style={{
                          background: 'var(--bg-700)', border: '1px solid var(--border)',
                          color: 'var(--text-primary)', borderRadius: 6,
                          padding: '5px 8px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        {['teacher', 'admin', 'researcher', 'student'].map(r => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && !loading && (
                  <tr><td colSpan={6} style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>No users found</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Sessions Tab ── */}
      {activeTab === 'sessions' && (
        <div className="card fade-in" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', fontSize: 13, fontWeight: 700 }}>
            All Class Sessions
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--bg-700)' }}>
                  {['Course', 'Owner', 'Status', 'Students', 'Date', 'Actions'].map(h => (
                    <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sessions.map((s, i) => (
                  <tr key={s.id} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-700)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <td style={{ padding: '12px 16px', fontWeight: 600 }}>{s.course_name}<br />
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.course_code || ''}</span>
                    </td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-secondary)', fontSize: 12 }}>
                      {s.owner?.full_name || s.owner?.email || '—'}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span style={{
                        background: s.status === 'active' ? 'rgba(16,185,129,0.15)' : s.status === 'completed' ? 'rgba(59,130,246,0.12)' : 'rgba(100,116,139,0.15)',
                        color: s.status === 'active' ? 'var(--accent-success)' : s.status === 'completed' ? 'var(--accent-primary)' : 'var(--text-muted)',
                        borderRadius: 999, padding: '2px 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                      }}>{s.status}</span>
                    </td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>{s.present_students}/{s.total_students}</td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontSize: 11 }}>
                      {s.session_date || new Date(s.created_at).toLocaleDateString()}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <button onClick={() => deleteSession(s.id)}
                        style={{
                          background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)',
                          color: 'var(--accent-danger)', borderRadius: 6,
                          padding: '4px 10px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
                        }}>Delete</button>
                    </td>
                  </tr>
                ))}
                {sessions.length === 0 && !loading && (
                  <tr><td colSpan={6} style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>No sessions found</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Alerts Tab ── */}
      {activeTab === 'alerts' && (
        <div className="card fade-in" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', fontSize: 13, fontWeight: 700 }}>
            Behavior Alerts — system-wide
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--bg-700)' }}>
                  {['Type', 'Severity', 'Message', 'Owner', 'Time', 'Status'].map(h => (
                    <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {alerts.map((a, i) => (
                  <tr key={a.id} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)', opacity: a.acknowledged ? 0.55 : 1 }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-700)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <td style={{ padding: '10px 16px', fontWeight: 600 }}>{a.alert_type}</td>
                    <td style={{ padding: '10px 16px' }}>
                      <span style={{
                        background: a.severity === 'high' ? 'rgba(239,68,68,0.15)' : a.severity === 'medium' ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.12)',
                        color: a.severity === 'high' ? 'var(--accent-danger)' : a.severity === 'medium' ? 'var(--accent-warning)' : 'var(--accent-success)',
                        borderRadius: 999, padding: '2px 8px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                      }}>{a.severity}</span>
                    </td>
                    <td style={{ padding: '10px 16px', color: 'var(--text-secondary)', maxWidth: 240 }}>{a.message}</td>
                    <td style={{ padding: '10px 16px', color: 'var(--text-secondary)', fontSize: 12 }}>
                      {a.owner?.full_name || a.owner?.email || '—'}
                    </td>
                    <td style={{ padding: '10px 16px', color: 'var(--text-muted)', fontSize: 11 }}>
                      {new Date(a.event_time).toLocaleString()}
                    </td>
                    <td style={{ padding: '10px 16px' }}>
                      {a.acknowledged
                        ? <span style={{ color: 'var(--accent-success)', fontSize: 11 }}>✅ Acknowledged</span>
                        : <button onClick={() => ackAlert(a.id)}
                            style={{
                              background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.3)',
                              color: 'var(--accent-success)', borderRadius: 6,
                              padding: '4px 10px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
                            }}>Acknowledge</button>
                      }
                    </td>
                  </tr>
                ))}
                {alerts.length === 0 && !loading && (
                  <tr><td colSpan={6} style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>No alerts found</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Models Tab ── */}
      {activeTab === 'models' && (
        <div className="card fade-in" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', fontSize: 13, fontWeight: 700 }}>
            AI Model Registry — toggle active state
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--bg-700)' }}>
                  {['Model', 'Category', 'Provider', 'Version', 'Default', 'Active'].map(h => (
                    <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {models.map((m, i) => (
                  <tr key={m.id} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-700)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <td style={{ padding: '12px 16px' }}>
                      <div style={{ fontWeight: 600 }}>{m.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{m.key}</div>
                    </td>
                    <td style={{ padding: '12px 16px', fontSize: 12, color: 'var(--accent-info)' }}>{m.category}</td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>{m.provider || '—'}</td>
                    <td style={{ padding: '12px 16px', color: 'var(--text-muted)' }}>{m.version || '—'}</td>
                    <td style={{ padding: '12px 16px' }}>
                      {m.is_default
                        ? <span style={{ color: 'var(--accent-warning)', fontSize: 12, fontWeight: 700 }}>★ Default</span>
                        : <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>—</span>
                      }
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <button onClick={() => toggleModel(m.id, m.is_active)}
                        style={{
                          background: m.is_active ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
                          border: `1px solid ${m.is_active ? 'rgba(16,185,129,0.3)' : 'rgba(239,68,68,0.3)'}`,
                          color: m.is_active ? 'var(--accent-success)' : 'var(--accent-danger)',
                          borderRadius: 6, padding: '4px 10px', fontSize: 11,
                          cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700,
                          minWidth: 72,
                        }}>{m.is_active ? '✅ Active' : '⛔ Inactive'}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
