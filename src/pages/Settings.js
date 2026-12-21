import React, { useEffect, useMemo, useState } from 'react';
import { getSupabaseConfigStatus } from '../lib/supabase';
import { getCurrentUser } from '../services/authService';
import {
  DEFAULT_APP_SETTINGS,
  getAllSettings,
  saveAllSettings,
  saveSettingsSection,
  resetSettingsToDefaults,
} from '../services/settingsService';
import { listModels, getMyModelSettings, setActiveModel } from '../services/modelService';
import { listConsents, deleteAllBiometrics } from '../services/consentService';
import { listFaceEmbeddings } from '../services/faceService';

const SECTIONS = [
  { id: 'cv', title: '📹 Computer Vision', icon: '📹' },
  { id: 'engagement', title: '🎯 Engagement Analysis', icon: '🎯' },
  { id: 'alerts', title: '🔔 Alerts & Notifications', icon: '🔔' },
  { id: 'privacy', title: '🔒 Privacy & Data', icon: '🔒' },
  { id: 'biometrics', title: '🧬 Biometric Data', icon: '🧬' },
  { id: 'models', title: '🧠 Model Change', icon: '🧠' },
];

function Toggle({ label, value, onChange }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
      <div style={{ fontSize: 13, fontWeight: 500 }}>{label}</div>
      <div className="toggle-switch" onClick={() => onChange(!value)}>
        <div className={`toggle-track ${value ? 'on' : ''}`}><div className="toggle-thumb" /></div>
        <span className="toggle-label" style={{ color: value ? 'var(--accent-success)' : 'var(--text-muted)', fontWeight: 600 }}>
          {value ? 'ON' : 'OFF'}
        </span>
      </div>
    </div>
  );
}

function Range({ label, value, min, max, onChange }) {
  return (
    <div style={{ padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 500 }}>{label}</div>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent-primary)' }}>{value}%</span>
      </div>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: '100%' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{min}%</span>
        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{max}%</span>
      </div>
    </div>
  );
}

function Select({ label, value, options, onChange }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,0.04)', gap: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 500 }}>{label}</div>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ background: 'var(--bg-700)', border: '1px solid var(--border)', color: 'var(--text-primary)', borderRadius: 'var(--radius-sm)', padding: '5px 10px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', minWidth: 180 }}
      >
        {options.map((o) => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}
      </select>
    </div>
  );
}

export default function Settings() {
  const [activeSection, setActiveSection] = useState('cv');
  const [settings, setSettings] = useState(DEFAULT_APP_SETTINGS);
  const [models, setModels] = useState([]);
  const [userModelSettings, setUserModelSettings] = useState([]);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [consents, setConsents] = useState([]);
  const [embeddingCount, setEmbeddingCount] = useState(0);
  const config = getSupabaseConfigStatus();

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      setError('');
      const [{ user: u }, { data: all }, { data: modelRows }, { data: myModels }] = await Promise.all([
        getCurrentUser(),
        getAllSettings(),
        listModels({ activeOnly: true }),
        getMyModelSettings(),
      ]);
      if (!mounted) return;
      setUser(u);
      if (all) setSettings(all);
      setModels(modelRows || []);
      setUserModelSettings(myModels || []);
      if (!u) setStatus('Not signed in: settings load/save uses defaults locally until auth is connected.');
      setLoading(false);
    })();
    return () => { mounted = false; };
  }, []);

  function updateSection(section, patch) {
    setSettings((prev) => ({ ...prev, [section]: { ...(prev[section] || {}), ...patch } }));
  }

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [consentResult, embeddingResult] = await Promise.all([
        listConsents(),
        listFaceEmbeddings(),
      ]);
      if (!mounted) return;
      setConsents(consentResult.data || []);
      setEmbeddingCount((embeddingResult.data || []).length);
    })();
    return () => { mounted = false; };
  }, []);

  async function handleDeleteAllBiometrics() {
    if (
      !window.confirm(
        `Delete all ${embeddingCount} stored face descriptor(s)? This cannot be undone and the students must be registered again.`
      )
    ) {
      return;
    }
    setSaving(true);
    setError('');
    setStatus('');
    const { error: deleteError } = await deleteAllBiometrics();
    setSaving(false);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    setEmbeddingCount(0);
    setStatus('All stored face descriptors were deleted.');
  }

  async function handleSaveAll() {
    setSaving(true); setError(''); setStatus('');
    try {
      const { error: err } = await saveAllSettings(settings);
      if (err) throw err;
      setStatus('All settings saved to Supabase.');
    } catch (e) {
      setError(e?.message || 'Failed to save settings. Ensure you are signed in and schema/RLS are applied.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSection() {
    if (activeSection === 'models') return handleSaveModels();
    setSaving(true); setError(''); setStatus('');
    try {
      const { error: err } = await saveSettingsSection(activeSection, settings[activeSection] || {});
      if (err) throw err;
      setStatus(`Saved ${activeSection} settings.`);
    } catch (e) {
      setError(e?.message || 'Failed to save section.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setSaving(true); setError(''); setStatus('');
    setSettings(DEFAULT_APP_SETTINGS);
    try {
      const { error: err } = await resetSettingsToDefaults();
      if (err) throw err;
      setStatus('Settings reset to defaults in Supabase.');
    } catch (e) {
      setStatus('Local defaults restored (the reset failed or you are not signed in).');
    } finally {
      setSaving(false);
    }
  }

  const modelCategories = useMemo(() => {
    const grouped = {};
    models.forEach((m) => { (grouped[m.category] = grouped[m.category] || []).push(m); });
    return grouped;
  }, [models]);

  function getSelectedModelKey(category) {
    const found = userModelSettings.find((s) => s.category === category);
    return found?.model_key || modelCategories[category]?.find((m) => m.is_default)?.key || '';
  }

  async function handleModelChange(category, modelKey) {
    const model = models.find((m) => m.key === modelKey);
    setSaving(true); setError(''); setStatus('');
    try {
      const { data, error: err } = await setActiveModel({
        category,
        modelId: model?.id,
        modelKey,
        enabled: true,
        parameters: {},
      });
      if (err) throw err;
      setUserModelSettings((prev) => {
        const next = prev.filter((p) => p.category !== category);
        if (data) next.push(data);
        return next;
      });
      // Keep CV section face detection label in sync for UX
      if (category === 'face_detection' && model?.name) {
        updateSection('cv', { face_detection: model.name.replace(' Face', '').replace(' Detection', '') });
      }
      setStatus(`Model changed: ${category} → ${model?.name || modelKey}`);
    } catch (e) {
      setError(e?.message || 'Failed to change model (sign in required).');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveModels() {
    setStatus('Model selections are saved when changed. Use model dropdowns to apply changes.');
  }

  const cv = settings.cv || DEFAULT_APP_SETTINGS.cv;
  const eng = settings.engagement || DEFAULT_APP_SETTINGS.engagement;
  const alerts = settings.alerts || DEFAULT_APP_SETTINGS.alerts;
  const privacy = settings.privacy || DEFAULT_APP_SETTINGS.privacy;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 20, alignItems: 'start' }}>
      <div className="card" style={{ padding: 8 }}>
        {SECTIONS.map((sec) => (
          <button key={sec.id} className={`nav-item ${activeSection === sec.id ? 'active' : ''}`} onClick={() => setActiveSection(sec.id)}>
            <span className="nav-icon">{sec.icon}</span>
            <span style={{ fontSize: 13 }}>{sec.title.split(' ').slice(1).join(' ')}</span>
          </button>
        ))}
        <div style={{ marginTop: 16, padding: '12px 8px' }}>
          <button className="btn btn-primary w-full" style={{ width: '100%', justifyContent: 'center' }} onClick={handleSaveAll} disabled={saving || loading}>
            {saving ? 'Saving…' : '💾 Save All'}
          </button>
          <button className="btn btn-secondary w-full" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} onClick={handleSaveSection} disabled={saving || loading}>
            Save Section
          </button>
          <button className="btn btn-secondary w-full" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} onClick={handleReset} disabled={saving || loading}>
            ↺ Reset to Defaults
          </button>
        </div>
        <div style={{ padding: '8px 8px 4px', fontSize: 10, color: 'var(--text-muted)' }}>
          {config.configured ? 'Supabase configured' : 'Supabase env missing'}{user ? ` · ${user.email}` : ' · guest'}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {(status || error) && (
          <div className="card" style={{ borderColor: error ? 'rgba(239,68,68,0.3)' : 'rgba(16,185,129,0.25)' }}>
            {status && <div style={{ color: 'var(--accent-success)', fontSize: 13 }}>{status}</div>}
            {error && <div style={{ color: 'var(--accent-danger)', fontSize: 13 }}>{error}</div>}
          </div>
        )}

        <div className="card fade-in">
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 18, fontWeight: 800 }}>{SECTIONS.find((s) => s.id === activeSection)?.title}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>Storage: settings persist to `app_settings`; model changes persist to `user_model_settings`.</div>
          </div>

          {loading ? <div style={{ color: 'var(--text-muted)' }}>Loading settings…</div> : null}

          {!loading && activeSection === 'cv' && (
            <>
              <Select label="Target Frame Rate" value={String(cv.fps)} options={['15', '24', '30', '60']} onChange={(v) => updateSection('cv', { fps: v })} />
              <Select label="Camera Resolution" value={cv.resolution} options={['720p', '1080p', '1440p', '4K']} onChange={(v) => updateSection('cv', { resolution: v })} />
              <Select
                label="Face Detection Model (display)"
                value={cv.face_detection}
                options={['YOLOv5', 'YOLOv8', 'MediaPipe', 'RetinaFace']}
                onChange={(v) => updateSection('cv', { face_detection: v })}
              />
              <Range label="Detection Confidence Threshold" value={Number(cv.confidence)} min={50} max={99} onChange={(v) => updateSection('cv', { confidence: v })} />
              <Toggle label="Facial Landmarks (68 points)" value={!!cv.landmarks} onChange={(v) => updateSection('cv', { landmarks: v })} />
              <Toggle label="Gaze Estimation" value={!!cv.gaze} onChange={(v) => updateSection('cv', { gaze: v })} />
            </>
          )}

          {!loading && activeSection === 'engagement' && (
            <>
              <Range label="Low Engagement Threshold (%)" value={Number(eng.low_threshold)} min={20} max={70} onChange={(v) => updateSection('engagement', { low_threshold: v })} />
              <Range label="High Engagement Threshold (%)" value={Number(eng.high_threshold)} min={60} max={95} onChange={(v) => updateSection('engagement', { high_threshold: v })} />
              <Select label="Analysis Window (seconds)" value={String(eng.window)} options={['10', '30', '60', '120']} onChange={(v) => updateSection('engagement', { window: v })} />
              <Toggle label="Posture Analysis" value={!!eng.posture} onChange={(v) => updateSection('engagement', { posture: v })} />
              <Toggle label="Drowsiness Detection" value={!!eng.drowsy} onChange={(v) => updateSection('engagement', { drowsy: v })} />
              <Toggle label="Phone Detection" value={!!eng.phone} onChange={(v) => updateSection('engagement', { phone: v })} />
            </>
          )}

          {!loading && activeSection === 'alerts' && (
            <>
              <Toggle label="Sound Alerts" value={!!alerts.sound_alert} onChange={(v) => updateSection('alerts', { sound_alert: v })} />
              <Toggle label="Email Notifications" value={!!alerts.email_alert} onChange={(v) => updateSection('alerts', { email_alert: v })} />
              <Toggle label="Alert on Drowsiness" value={!!alerts.drowsy_alert} onChange={(v) => updateSection('alerts', { drowsy_alert: v })} />
              <Toggle label="Alert on Phone Use" value={!!alerts.phone_alert} onChange={(v) => updateSection('alerts', { phone_alert: v })} />
              <Toggle label="Alert on Low Engagement" value={!!alerts.low_eng_alert} onChange={(v) => updateSection('alerts', { low_eng_alert: v })} />
              <Select label="Alert Cooldown (minutes)" value={String(alerts.alert_cooldown)} options={['1', '3', '5', '10', '15']} onChange={(v) => updateSection('alerts', { alert_cooldown: v })} />
            </>
          )}

          {!loading && activeSection === 'privacy' && (
            <>
              <Toggle label="Anonymize Student Faces in Logs" value={!!privacy.anonymize} onChange={(v) => updateSection('privacy', { anonymize: v })} />
              <Toggle label="Save Video Recordings" value={!!privacy.save_video} onChange={(v) => updateSection('privacy', { save_video: v })} />
              <Select label="Data Retention (days)" value={String(privacy.retention)} options={['7', '30', '90', '180', '365']} onChange={(v) => updateSection('privacy', { retention: v })} />
              <Toggle label="Student Consent Required" value={!!privacy.consent} onChange={(v) => updateSection('privacy', { consent: v })} />
            </>
          )}

          {!loading && activeSection === 'biometrics' && (
            <>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
                Face descriptors (128-dimension SFace embeddings) are biometric
                data. They are stored per teacher, never uploaded as images, and
                can be deleted here or per student in the Face Registry.
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
                <div style={{ background: 'var(--bg-700)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Stored descriptors</div>
                  <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>{embeddingCount}</div>
                </div>
                <div style={{ background: 'var(--bg-700)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Consent records granted</div>
                  <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>
                    {consents.filter((consent) => consent.granted).length}
                  </div>
                </div>
              </div>

              <Toggle
                label="Require consent before any registration (recommended)"
                value={privacy.consent !== false}
                onChange={(v) => updateSection('privacy', { consent: v })}
              />
              <Toggle
                label="Anonymize student names in the recognition log"
                value={!!privacy.anonymize}
                onChange={(v) => updateSection('privacy', { anonymize: v })}
              />
              <Toggle
                label="Never store video frames (always true in this build)"
                value={!privacy.save_video}
                onChange={(v) => updateSection('privacy', { save_video: !v })}
              />

              <div style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={handleDeleteAllBiometrics}
                  disabled={saving || embeddingCount === 0}
                >
                  🗑 Delete all biometric data
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    setSaving(true);
                    const { data } = await listConsents();
                    setConsents(data || []);
                    setSaving(false);
                    setStatus('Consent records refreshed.');
                  }}
                  disabled={saving}
                >
                  ↻ Refresh consent records
                </button>
              </div>

              {consents.length > 0 && (
                <div className="attendance-history-list" style={{ marginTop: 16 }}>
                  {consents.map((consent) => (
                    <div className="attendance-history-item" key={consent.id}>
                      <div className="attendance-history-item-title">
                        {consent.subject_name || consent.student_id}
                      </div>
                      <div className="attendance-history-item-meta">
                        {consent.granted
                          ? `Granted ${new Date(consent.granted_at).toLocaleDateString()}`
                          : `Revoked ${new Date(consent.revoked_at).toLocaleDateString()}`}
                        {consent.witness_name ? ` · ${consent.witness_name}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {!loading && activeSection === 'models' && (
            <>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
                Model change writes active selections to `user_model_settings` (per user, per category). Models are seeded in `models` table by `supabase/schema.sql`.
              </div>
              {Object.keys(modelCategories).length === 0 && (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No models loaded. Run `supabase/schema.sql` and ensure RLS allows reading `models`.</div>
              )}
              {Object.entries(modelCategories).map(([category, items]) => (
                <div key={category} style={{ padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, textTransform: 'capitalize' }}>{category.replace(/_/g, ' ')}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Active model for this pipeline stage</div>
                    </div>
                    <select
                      value={getSelectedModelKey(category)}
                      onChange={(e) => handleModelChange(category, e.target.value)}
                      disabled={saving || !user}
                      style={{ background: 'var(--bg-700)', border: '1px solid var(--border)', color: 'var(--text-primary)', borderRadius: 'var(--radius-sm)', padding: '6px 10px', fontSize: 12, fontFamily: 'inherit', minWidth: 260 }}
                    >
                      <option value="">Select model…</option>
                      {items.map((m) => (
                        <option key={m.key} value={m.key}>{m.name} ({m.provider}{m.version ? ` ${m.version}` : ''}){m.is_default ? ' — default' : ''}</option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
              {!user && <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>Sign in to persist model changes.</div>}
            </>
          )}
        </div>

        <div className="card fade-in">
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 14 }}>💻 System</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {[
              { label: 'Supabase', val: config.configured ? 'Configured' : 'Missing env' },
              { label: 'Project', val: 'wnzhdurevvhbvgooerjk' },
              { label: 'CV Engine', val: 'YuNet + SFace + YOLOv8n (phone)' },
              { label: 'Runtime', val: 'In-browser (onnxruntime-web)' },
              { label: 'Engagement', val: 'Observable indicator model (heuristic-v1)' },
              { label: 'Database', val: 'Supabase PostgreSQL' },
              { label: 'SQL Schema', val: 'supabase/supabase_final.sql' },
              { label: 'Camera', val: 'Browser webcam (getUserMedia)' },
            ].map((item) => (
              <div key={item.label} style={{ background: 'var(--bg-700)', borderRadius: 8, padding: '8px 12px', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 2 }}>{item.label}</div>
                <div style={{ fontSize: 12, fontWeight: 600, fontFamily: 'monospace' }}>{item.val}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
