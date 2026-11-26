import React, { useCallback, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import LoginPage from './pages/LoginPage';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import Dashboard from './pages/Dashboard';
import LiveMonitor from './pages/LiveMonitor';
import ClassSchedule from './pages/ClassSchedule';
import AttendanceHistory from './pages/AttendanceHistory';
import FaceRegistry from './pages/FaceRegistry';
import StudentAnalytics from './pages/StudentAnalytics';
import EngagementReport from './pages/EngagementReport';
import Settings from './pages/Settings';
import AlertCenter from './pages/AlertCenter';
import Profile from './pages/Profile';
import AdminPanel from './pages/AdminPanel';

function AppShell() {
  const { user, loading } = useAuth();
  const [activePage, setActivePage] = useState('dashboard');
  // The class that a teacher chose in the schedule and wants to monitor.
  const [liveTarget, setLiveTarget] = useState(null);

  const navigate = useCallback((page) => setActivePage(page), []);

  const handleStartLive = useCallback((target) => {
    setLiveTarget(target);
    setActivePage('live-monitor');
  }, []);

  if (loading) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center',
        justifyContent: 'center', flexDirection: 'column', gap: 16,
        background: 'var(--bg-900)',
      }}>
        <div style={{
          width: 48, height: 48, border: '3px solid var(--border)',
          borderTopColor: 'var(--accent-primary)', borderRadius: '50%',
          animation: 'spin 0.8s linear infinite',
        }} />
        <span style={{ color: 'var(--text-muted)', fontSize: 14 }}>Loading…</span>
      </div>
    );
  }

  if (!user) return <LoginPage />;

  const pages = {
    'dashboard':          <Dashboard onNavigate={navigate} liveTarget={liveTarget} />,
    'class-schedule':     <ClassSchedule onStartLive={handleStartLive} liveTarget={liveTarget} />,
    'live-monitor':       <LiveMonitor liveTarget={liveTarget} onNavigate={navigate} />,
    'face-registry':      <FaceRegistry />,
    'attendance-history': <AttendanceHistory onNavigate={navigate} />,
    'student-analytics':  <StudentAnalytics />,
    'engagement-report':  <EngagementReport onNavigate={navigate} />,
    'alert-center':       <AlertCenter />,
    'settings':           <Settings />,
    'profile':            <Profile />,
    'admin':              <AdminPanel />,
  };

  return (
    <div className="app-shell">
      <Sidebar activePage={activePage} setActivePage={setActivePage} />
      <div className="main-content">
        <Topbar activePage={activePage} setActivePage={setActivePage} />
        <main className="page-content">
          {pages[activePage] ?? <Dashboard onNavigate={navigate} liveTarget={liveTarget} />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
