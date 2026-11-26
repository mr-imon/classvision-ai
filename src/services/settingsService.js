import { supabase, requireUser } from '../lib/supabase';

// Default settings aligned with src/pages/Settings.js
export const DEFAULT_APP_SETTINGS = {
  cv: {
    fps: '24',
    resolution: '1080p',
    face_detection: 'YOLOv8',
    confidence: 85,
    landmarks: true,
    gaze: true,
  },
  engagement: {
    low_threshold: 50,
    high_threshold: 75,
    window: '30',
    posture: true,
    drowsy: true,
    phone: true,
  },
  alerts: {
    sound_alert: false,
    email_alert: false,
    drowsy_alert: true,
    phone_alert: true,
    low_eng_alert: true,
    alert_cooldown: '5',
  },
  privacy: {
    anonymize: true,
    save_video: false,
    retention: '30',
    consent: true,
  },
};

export async function getSettingsSection(section) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: DEFAULT_APP_SETTINGS[section] || {}, error: authError };

  const { data, error } = await supabase
    .from('app_settings')
    .select('settings, updated_at')
    .eq('user_id', user.id)
    .eq('section', section)
    .maybeSingle();

  if (error) return { data: DEFAULT_APP_SETTINGS[section] || {}, error };
  return {
    data: { ...(DEFAULT_APP_SETTINGS[section] || {}), ...(data?.settings || {}) },
    error: null,
  };
}

export async function getAllSettings() {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: { ...DEFAULT_APP_SETTINGS }, error: authError };

  const { data, error } = await supabase
    .from('app_settings')
    .select('section, settings')
    .eq('user_id', user.id);

  if (error) return { data: { ...DEFAULT_APP_SETTINGS }, error };
  const merged = { ...DEFAULT_APP_SETTINGS };
  (data || []).forEach((row) => {
    merged[row.section] = { ...(DEFAULT_APP_SETTINGS[row.section] || {}), ...(row.settings || {}) };
  });
  return { data: merged, error: null };
}

export async function saveSettingsSection(section, settings) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('app_settings')
    .upsert(
      {
        user_id: user.id,
        section,
        settings,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,section' }
    )
    .select()
    .single();

  return { data, error };
}

export async function saveAllSettings(allSettings) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const rows = Object.entries(allSettings).map(([section, settings]) => ({
    user_id: user.id,
    section,
    settings,
    updated_at: new Date().toISOString(),
  }));

  const { data, error } = await supabase
    .from('app_settings')
    .upsert(rows, { onConflict: 'user_id,section' })
    .select();

  return { data, error };
}

export async function resetSettingsToDefaults(sections = Object.keys(DEFAULT_APP_SETTINGS)) {
  const defaults = {};
  sections.forEach((s) => {
    if (DEFAULT_APP_SETTINGS[s]) defaults[s] = DEFAULT_APP_SETTINGS[s];
  });
  return saveAllSettings(defaults);
}
