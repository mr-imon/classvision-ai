import React, { useEffect, useState } from 'react';
import { getMyProfile, updateMyProfile, upsertMyProfile } from '../services/profileService';
import { getCurrentUser } from '../services/authService';
import { getSupabaseConfigStatus } from '../lib/supabase';

const EMPTY = {
  full_name: '',
  display_name: '',
  role: 'teacher',
  institution: '',
  department: '',
  bio: '',
  phone: '',
  timezone: 'UTC',
  avatar_url: '',
};

export default function Profile() {
  const [user, setUser] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const config = getSupabaseConfigStatus();

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      setError('');
      const { user: u } = await getCurrentUser();
      if (!mounted) return;
      setUser(u);
      if (!u) {
        setLoading(false);
        setMessage('Sign in to load and edit your profile (RLS requires authentication).');
        return;
      }
      const { data, error: err } = await getMyProfile();
      if (!mounted) return;
      if (err) setError(err.message || 'Failed to load profile');
      if (data) {
        setForm({
          full_name: data.full_name || '',
          display_name: data.display_name || '',
          role: data.role || 'teacher',
          institution: data.institution || '',
          department: data.department || '',
          bio: data.bio || '',
          phone: data.phone || '',
          timezone: data.timezone || 'UTC',
          avatar_url: data.avatar_url || '',
        });
      }
      setLoading(false);
    })();
    return () => { mounted = false; };
  }, []);

  function setField(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const fn = user ? updateMyProfile : upsertMyProfile;
      const { error: err } = await fn(form);
      if (err) throw err;
      setMessage('Profile saved successfully.');
    } catch (err) {
      setError(err?.message || 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  }

  const fields = [
    { key: 'full_name', label: 'Full name', type: 'text' },
    { key: 'display_name', label: 'Display name', type: 'text' },
    { key: 'role', label: 'Role', type: 'select', options: ['teacher', 'admin', 'researcher', 'student'] },
    { key: 'institution', label: 'Institution', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'timezone', label: 'Timezone', type: 'text' },
    { key: 'avatar_url', label: 'Avatar URL', type: 'text' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 820 }}>
      <div className="card fade-in">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>👤 Profile Editing</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              Manage your teacher/researcher profile stored in Supabase (`profiles`).
            </div>
          </div>
          <span className={`badge ${config.configured ? 'badge-success' : 'badge-warning'}`}>
            {config.configured ? 'Supabase configured' : 'Supabase env missing'}
          </span>
        </div>
        {user && (
          <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
            Signed in as <strong>{user.email}</strong>
          </div>
        )}
        {message && <div style={{ marginTop: 12, color: 'var(--accent-success)', fontSize: 13 }}>{message}</div>}
        {error && <div style={{ marginTop: 12, color: 'var(--accent-danger)', fontSize: 13 }}>{error}</div>}
      </div>

      <form className="card fade-in" onSubmit={handleSave}>
        {loading ? (
          <div style={{ color: 'var(--text-muted)' }}>Loading profile…</div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              {fields.map((f) => (
                <label key={f.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{f.label}</span>
                  {f.type === 'select' ? (
                    <select
                      value={form[f.key]}
                      onChange={(e) => setField(f.key, e.target.value)}
                      style={{
                        background: 'var(--bg-700)', border: '1px solid var(--border)', color: 'var(--text-primary)',
                        borderRadius: 'var(--radius-sm)', padding: '10px 12px', fontFamily: 'inherit'
                      }}
                    >
                      {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={form[f.key]}
                      onChange={(e) => setField(f.key, e.target.value)}
                      style={{
                        background: 'var(--bg-700)', border: '1px solid var(--border)', color: 'var(--text-primary)',
                        borderRadius: 'var(--radius-sm)', padding: '10px 12px', fontFamily: 'inherit'
                      }}
                    />
                  )}
                </label>
              ))}
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Bio</span>
              <textarea
                value={form.bio}
                onChange={(e) => setField('bio', e.target.value)}
                rows={4}
                style={{
                  background: 'var(--bg-700)', border: '1px solid var(--border)', color: 'var(--text-primary)',
                  borderRadius: 'var(--radius-sm)', padding: '10px 12px', fontFamily: 'inherit', resize: 'vertical'
                }}
              />
            </label>
            <div style={{ marginTop: 16, display: 'flex', gap: 10 }}>
              <button className="btn btn-primary" type="submit" disabled={saving || !user}>
                {saving ? 'Saving…' : '💾 Save Profile'}
              </button>
              <button className="btn btn-secondary" type="button" onClick={() => setForm(EMPTY)} disabled={saving}>
                Clear form
              </button>
            </div>
            {!user && (
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>
                Note: sign in with a Supabase Auth account (or create a test user in Supabase Auth), then reload.
              </div>
            )}
          </>
        )}
      </form>
    </div>
  );
}
