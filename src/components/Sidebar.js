import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { listAlerts } from '../services/alertService';

const NAV_ITEMS = [
  { id: 'dashboard',         label: 'Dashboard',         icon: '📊', section: 'MAIN' },
  { id: 'class-schedule',    label: 'Class Schedule',    icon: '🗓️', section: 'MAIN' },
  { id: 'live-monitor',      label: 'Live Monitor',       icon: '📹', section: 'MAIN', badge: 'LIVE' },
  { id: 'face-registry',     label: 'Face Registry',      icon: '🧬', section: 'MAIN' },
  { id: 'attendance-history',label: 'Attendance History', icon: '🗒️', section: 'ANALYSIS' },
  { id: 'student-analytics', label: 'Student Analytics', icon: '👥', section: 'ANALYSIS' },
  { id: 'engagement-report', label: 'Engagement Report', icon: '📈', section: 'ANALYSIS' },
  { id: 'alert-center',      label: 'Alert Center',       icon: '🔔', section: 'ANALYSIS' },
  { id: 'settings',          label: 'Settings',           icon: '⚙️', section: 'SYSTEM' },
  { id: 'profile',           label: 'Profile',            icon: '👤', section: 'SYSTEM' },
  { id: 'admin',             label: 'Admin Panel',        icon: '🛡️', section: 'SYSTEM', adminOnly: true },
];

export default function Sidebar({ activePage, setActivePage }) {
  const { user, profile, signOut } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const [alertCount, setAlertCount] = useState(0);

  // The badge reflects the real, unacknowledged alert count.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const { data, error } = await listAlerts({ acknowledged: false, limit: 100 });
      if (cancelled) return;
      if (!error && data) setAlertCount(data.length);
    };
    load();
    const timer = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activePage]);

  const visibleItems = NAV_ITEMS.filter(i => !i.adminOnly || isAdmin);
  const sections = [...new Set(visibleItems.map(i => i.section))];

  const displayName = profile?.display_name || profile?.full_name || user?.email?.split('@')[0] || 'User';
  const roleLabel   = profile?.role ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1) : 'User';

  return (
    <aside className="sidebar">
      {/* Logo */}
      <div className="sidebar-logo">
        <div className="sidebar-logo-icon">🎓</div>
        <h1>EduVision AI</h1>
        <p>Engagement Analysis System</p>
      </div>

      {/* Nav */}
      <nav className="sidebar-nav">
        {sections.map(section => (
          <div key={section}>
            <div className="nav-section-label">{section}</div>
            {visibleItems.filter(i => i.section === section).map(item => (
              <button
                key={item.id}
                className={`nav-item ${activePage === item.id ? 'active' : ''}`}
                onClick={() => setActivePage(item.id)}
              >
                <span className="nav-icon">{item.icon}</span>
                <span style={{ flex: 1 }}>{item.label}</span>
                {item.badge && (
                  <span style={{
                    background: 'var(--accent-success)', color: 'white',
                    fontSize: 9, fontWeight: 800, padding: '2px 6px',
                    borderRadius: 999, letterSpacing: '0.08em'
                  }}>{item.badge}</span>
                )}
                {item.id === 'alert-center' && alertCount > 0 && (
                  <span className="nav-badge">{alertCount}</span>
                )}
                {item.adminOnly && (
                  <span style={{
                    background: 'rgba(239,68,68,0.15)', color: 'var(--accent-danger)',
                    fontSize: 9, fontWeight: 800, padding: '2px 6px',
                    borderRadius: 999, letterSpacing: '0.06em',
                  }}>ADMIN</span>
                )}
              </button>
            ))}
          </div>
        ))}
      </nav>

      {/* Footer: user info + logout */}
      <div className="sidebar-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 36, height: 36, borderRadius: '50%',
            background: 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 16, flexShrink: 0,
            overflow: 'hidden',
          }}>
            {profile?.avatar_url
              ? <img src={profile.avatar_url} alt="avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : (isAdmin ? '🛡️' : '👨‍🏫')
            }
          </div>
          <div style={{ overflow: 'hidden' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {displayName}
            </div>
            <div style={{ fontSize: 11, color: isAdmin ? 'var(--accent-danger)' : 'var(--text-muted)', fontWeight: isAdmin ? 700 : 400 }}>
              {roleLabel}
            </div>
          </div>
        </div>

        {/* Logout button */}
        <button
          onClick={signOut}
          style={{
            marginTop: 10,
            width: '100%',
            background: 'rgba(239,68,68,0.08)',
            border: '1px solid rgba(239,68,68,0.2)',
            color: 'var(--accent-danger)',
            borderRadius: 'var(--radius-sm)',
            padding: '8px 0',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
            fontFamily: 'inherit',
            transition: 'all 0.18s',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(239,68,68,0.18)'; e.currentTarget.style.borderColor = 'rgba(239,68,68,0.5)'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'rgba(239,68,68,0.08)'; e.currentTarget.style.borderColor = 'rgba(239,68,68,0.2)'; }}
        >
          🚪 Sign Out
        </button>
      </div>
    </aside>
  );
}
