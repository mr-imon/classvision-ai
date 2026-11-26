import React, { useState } from 'react';
import { supabase } from '../lib/supabase';

/* ─── Shared input style ───────────────────────────────────────── */
const inputStyle = {
  width: '100%',
  background: 'var(--bg-700)',
  border: '1px solid var(--border)',
  color: 'var(--text-primary)',
  borderRadius: 'var(--radius-sm)',
  padding: '12px 14px',
  fontFamily: 'inherit',
  fontSize: 14,
  outline: 'none',
  transition: 'border-color 0.2s',
};

const labelStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const labelTextStyle = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--text-muted)',
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
};

/* ─── Tab: Login ───────────────────────────────────────────────── */
function LoginTab({ onSwitch }) {
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');

  async function handleLogin(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    if (err) setError(err.message);
    setLoading(false);
  }

  return (
    <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <label style={labelStyle}>
        <span style={labelTextStyle}>Email</span>
        <input
          type="email"
          autoComplete="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          style={inputStyle}
          placeholder="admin@example.com"
          required
        />
      </label>

      <label style={labelStyle}>
        <span style={labelTextStyle}>Password</span>
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          style={inputStyle}
          placeholder="••••••••"
          required
        />
      </label>

      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          color: 'var(--accent-danger)', borderRadius: 'var(--radius-sm)',
          padding: '10px 14px', fontSize: 13,
        }}>
          ⚠️ {error}
        </div>
      )}

      <button
        type="submit"
        disabled={loading}
        className="btn btn-primary"
        style={{ padding: '12px', fontSize: 14, fontWeight: 700, marginTop: 4 }}
      >
        {loading ? 'Signing in…' : '🔐 Sign In'}
      </button>

      <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
        Don't have an account?{' '}
        <button type="button" onClick={onSwitch}
          style={{ background: 'none', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          Create account
        </button>
      </div>
    </form>
  );
}

/* ─── Tab: Register ────────────────────────────────────────────── */
function RegisterTab({ onSwitch }) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole]         = useState('teacher');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [success, setSuccess]   = useState('');

  async function handleRegister(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSuccess('');
    const { error: err } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName, role } },
    });
    if (err) {
      setError(err.message);
    } else {
      setSuccess('Account created! Check your email to confirm, then sign in.');
    }
    setLoading(false);
  }

  return (
    <form onSubmit={handleRegister} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <label style={labelStyle}>
        <span style={labelTextStyle}>Full Name</span>
        <input
          type="text"
          value={fullName}
          onChange={e => setFullName(e.target.value)}
          style={inputStyle}
          placeholder="Dr. Jane Smith"
          required
        />
      </label>

      <label style={labelStyle}>
        <span style={labelTextStyle}>Email</span>
        <input
          type="email"
          autoComplete="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          style={inputStyle}
          placeholder="you@university.edu"
          required
        />
      </label>

      <label style={labelStyle}>
        <span style={labelTextStyle}>Password</span>
        <input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          style={inputStyle}
          placeholder="Min. 8 characters"
          minLength={8}
          required
        />
      </label>

      <label style={labelStyle}>
        <span style={labelTextStyle}>Role</span>
        <select
          value={role}
          onChange={e => setRole(e.target.value)}
          style={{ ...inputStyle }}
        >
          <option value="teacher">Teacher</option>
          <option value="researcher">Researcher</option>
          <option value="admin">Admin</option>
          <option value="student">Student</option>
        </select>
      </label>

      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          color: 'var(--accent-danger)', borderRadius: 'var(--radius-sm)',
          padding: '10px 14px', fontSize: 13,
        }}>
          ⚠️ {error}
        </div>
      )}

      {success && (
        <div style={{
          background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.3)',
          color: 'var(--accent-success)', borderRadius: 'var(--radius-sm)',
          padding: '10px 14px', fontSize: 13,
        }}>
          ✅ {success}
        </div>
      )}

      <button
        type="submit"
        disabled={loading}
        className="btn btn-primary"
        style={{ padding: '12px', fontSize: 14, fontWeight: 700, marginTop: 4 }}
      >
        {loading ? 'Creating account…' : '🚀 Create Account'}
      </button>

      <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
        Already have an account?{' '}
        <button type="button" onClick={onSwitch}
          style={{ background: 'none', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          Sign in
        </button>
      </div>
    </form>
  );
}

/* ─── Main LoginPage ───────────────────────────────────────────── */
export default function LoginPage() {
  const [tab, setTab] = useState('login'); // 'login' | 'register'

  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--bg-900)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* Background glow blobs */}
      <div style={{
        position: 'absolute', top: '-20%', left: '-10%',
        width: 500, height: 500, borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(59,130,246,0.08) 0%, transparent 70%)',
        pointerEvents: 'none',
      }} />
      <div style={{
        position: 'absolute', bottom: '-20%', right: '-10%',
        width: 600, height: 600, borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(99,102,241,0.07) 0%, transparent 70%)',
        pointerEvents: 'none',
      }} />

      <div style={{
        width: '100%',
        maxWidth: 440,
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: 'var(--shadow-lg)',
        padding: 36,
        position: 'relative',
        zIndex: 1,
        animation: 'fadeIn 0.4s ease',
      }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{
            width: 60, height: 60, borderRadius: '50%',
            background: 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 28, margin: '0 auto 12px',
            boxShadow: '0 0 24px rgba(59,130,246,0.35)',
          }}>🎓</div>
          <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.03em' }}>EduVision AI</h1>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
            Classroom Engagement Analysis System
          </p>
        </div>

        {/* Tabs */}
        <div style={{
          display: 'flex',
          background: 'var(--bg-700)',
          borderRadius: 'var(--radius-sm)',
          padding: 4,
          marginBottom: 24,
          gap: 4,
        }}>
          {['login', 'register'].map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                flex: 1,
                padding: '8px 0',
                borderRadius: 6,
                border: 'none',
                cursor: 'pointer',
                fontFamily: 'inherit',
                fontSize: 13,
                fontWeight: 600,
                transition: 'all 0.2s',
                background: tab === t ? 'var(--accent-primary)' : 'transparent',
                color: tab === t ? 'white' : 'var(--text-muted)',
              }}
            >
              {t === 'login' ? '🔑 Sign In' : '📝 Register'}
            </button>
          ))}
        </div>

        {tab === 'login'
          ? <LoginTab onSwitch={() => setTab('register')} />
          : <RegisterTab onSwitch={() => setTab('login')} />
        }
      </div>
    </div>
  );
}
