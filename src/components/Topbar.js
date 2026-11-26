import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';

const PAGE_TITLES = {
  'dashboard':          { title: 'Dashboard Overview',    subtitle: 'Real-time classroom engagement summary' },
  'class-schedule':     { title: 'Class Schedule',        subtitle: 'Plan classes and start live monitoring sessions' },
  'live-monitor':       { title: 'Live Monitor',          subtitle: 'Live recognition, automatic attendance and engagement' },
  'face-registry':      { title: 'Face Registry',         subtitle: 'Student face registration and snapshot recognition' },
  'attendance-history': { title: 'Attendance History',    subtitle: 'Session-by-session attendance, corrections and exports' },
  'student-analytics':  { title: 'Student Analytics',    subtitle: 'Per-student engagement breakdown' },
  'engagement-report':  { title: 'Engagement Report',    subtitle: 'Historical trends and session insights' },
  'alert-center':       { title: 'Alert Center',          subtitle: 'Behavioral alerts and notifications' },
  'settings':           { title: 'Settings',              subtitle: 'System configuration and preferences' },
  'profile':            { title: 'Profile',               subtitle: 'Edit your account and teacher profile' },
  'admin':              { title: '🛡️ Admin Panel',        subtitle: 'Full system control and user management' },
};

export default function Topbar({ activePage, setActivePage }) {
  const [time, setTime] = useState(new Date());
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, profile, isAdmin, signOut } = useAuth();

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const handler = () => setMenuOpen(false);
    window.addEventListener('click', handler);
    return () => window.removeEventListener('click', handler);
  }, [menuOpen]);

  const { title, subtitle } = PAGE_TITLES[activePage] || PAGE_TITLES.dashboard;
  const fmt = n => String(n).padStart(2, '0');
  const timeStr = `${fmt(time.getHours())}:${fmt(time.getMinutes())}:${fmt(time.getSeconds())}`;

  const displayName = profile?.display_name || profile?.full_name || user?.email?.split('@')[0] || 'User';

  return (
    <header className="topbar">
      {/* Left: Page title */}
      <div>
        <h2 style={{ fontSize: 18, fontWeight: 700, letterSpacing: '-0.02em' }}>{title}</h2>
        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 1 }}>{subtitle}</p>
      </div>

      {/* Right: Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {/* Live Clock */}
        <div style={{
          background: 'var(--bg-700)', borderRadius: 'var(--radius-sm)',
          padding: '6px 14px', display: 'flex', alignItems: 'center', gap: 8,
          border: '1px solid var(--border)'
        }}>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>🕐</span>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 13, fontWeight: 600, letterSpacing: '0.08em' }}>
            {timeStr}
          </span>
        </div>

        {/* Live status */}
        <div className="status-live">
          <span className="pulse-dot" style={{ background: 'var(--accent-success)' }} />
          LIVE
        </div>

        {/* CV info */}
        <div style={{
          background: 'var(--bg-700)', borderRadius: 'var(--radius-sm)',
          padding: '6px 14px', border: '1px solid var(--border)',
          display: 'flex', alignItems: 'center', gap: 6
        }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>CV</span>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-info)' }}>IN BROWSER</span>
        </div>

        {/* User avatar / menu */}
        <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
          <button
            onClick={() => setMenuOpen(o => !o)}
            style={{
              width: 36, height: 36, borderRadius: '50%',
              background: 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))',
              border: menuOpen ? '2px solid var(--accent-primary)' : '2px solid transparent',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 16, cursor: 'pointer', transition: 'border 0.18s',
              overflow: 'hidden',
            }}
          >
            {profile?.avatar_url
              ? <img src={profile.avatar_url} alt="avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : (isAdmin ? '🛡️' : '👤')
            }
          </button>

          {menuOpen && (
            <div style={{
              position: 'absolute', top: 44, right: 0, minWidth: 200,
              background: 'var(--bg-card)', border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-lg)',
              zIndex: 100, overflow: 'hidden',
              animation: 'fadeIn 0.15s ease',
            }}>
              {/* User info */}
              <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>{displayName}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{user?.email}</div>
                {isAdmin && (
                  <span style={{
                    display: 'inline-block', marginTop: 6,
                    background: 'rgba(239,68,68,0.15)', color: 'var(--accent-danger)',
                    border: '1px solid rgba(239,68,68,0.3)',
                    borderRadius: 999, padding: '1px 8px', fontSize: 10, fontWeight: 800,
                  }}>ADMIN</span>
                )}
              </div>

              {/* Menu items */}
              {[
                { label: '👤 Profile',     page: 'profile' },
                { label: '⚙️ Settings',   page: 'settings' },
                ...(isAdmin ? [{ label: '🛡️ Admin Panel', page: 'admin' }] : []),
              ].map(item => (
                <button key={item.page} onClick={() => { setActivePage(item.page); setMenuOpen(false); }}
                  style={{
                    width: '100%', padding: '11px 16px', background: 'none',
                    border: 'none', color: 'var(--text-primary)', cursor: 'pointer',
                    textAlign: 'left', fontSize: 13, fontFamily: 'inherit',
                    transition: 'background 0.15s', display: 'block',
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-700)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'none'}
                >{item.label}</button>
              ))}

              {/* Divider + logout */}
              <div style={{ borderTop: '1px solid var(--border)', padding: '6px' }}>
                <button onClick={signOut}
                  style={{
                    width: '100%', padding: '10px 10px',
                    background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)',
                    color: 'var(--accent-danger)', cursor: 'pointer', borderRadius: 'var(--radius-sm)',
                    textAlign: 'left', fontSize: 13, fontFamily: 'inherit', fontWeight: 600,
                    transition: 'all 0.15s',
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(239,68,68,0.18)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'rgba(239,68,68,0.08)'}
                >🚪 Sign Out</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
