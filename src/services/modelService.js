import { supabase, requireUser } from '../lib/supabase';

export async function listModels({ category, activeOnly = true } = {}) {
  let query = supabase.from('models').select('*').order('category').order('is_default', { ascending: false }).order('name');
  if (category) query = query.eq('category', category);
  if (activeOnly) query = query.eq('is_active', true);
  const { data, error } = await query;
  return { data: data || [], error };
}

export async function getModelByKey(key) {
  const { data, error } = await supabase.from('models').select('*').eq('key', key).maybeSingle();
  return { data, error };
}

export async function getModelCategories() {
  const { data, error } = await listModels({ activeOnly: true });
  if (error) return { data: {}, error };
  const grouped = (data || []).reduce((acc, m) => {
    (acc[m.category] = acc[m.category] || []).push(m);
    return acc;
  }, {});
  return { data: grouped, error: null };
}

// Model change: get user's active model per category
export async function getMyModelSettings() {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  const { data, error } = await supabase
    .from('user_model_settings')
    .select('*, model:models(*)')
    .eq('user_id', user.id);

  return { data: data || [], error };
}

export async function getMyModelSettingByCategory(category) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('user_model_settings')
    .select('*, model:models(*)')
    .eq('user_id', user.id)
    .eq('category', category)
    .maybeSingle();

  return { data, error };
}

// Model change: set active model for a category
export async function setActiveModel({ category, modelId, modelKey, parameters = {}, enabled = true }) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  let resolvedKey = modelKey;
  if (!resolvedKey && modelId) {
    const { data: m } = await supabase.from('models').select('key').eq('id', modelId).maybeSingle();
    resolvedKey = m?.key || null;
  }

  const { data, error } = await supabase
    .from('user_model_settings')
    .upsert(
      {
        user_id: user.id,
        category,
        model_id: modelId || null,
        model_key: resolvedKey,
        parameters,
        enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,category' }
    )
    .select('*, model:models(*)')
    .single();

  return { data, error };
}

export async function updateModelParameters(category, parameters) {
  const { data: current, error: getError } = await getMyModelSettingByCategory(category);
  if (getError) return { data: null, error: getError };
  return setActiveModel({
    category,
    modelId: current?.model_id,
    modelKey: current?.model_key,
    parameters: { ...(current?.parameters || {}), ...parameters },
    enabled: current?.enabled ?? true,
  });
}

// Resolve effective model for a category: user setting -> default model
export async function getEffectiveModel(category) {
  const { data: userSetting } = await getMyModelSettingByCategory(category);
  if (userSetting?.model) return { data: { ...userSetting.model, source: 'user', parameters: userSetting.parameters }, error: null };

  const { data, error } = await supabase
    .from('models')
    .select('*')
    .eq('category', category)
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .limit(1)
    .maybeSingle();

  return { data: data ? { ...data, source: 'default', parameters: {} } : null, error };
}

export async function getEffectiveModelsMap() {
  const categories = [
    'face_detection', 'landmark_extraction', 'gaze_estimation',
    'pose_estimation', 'engagement_scoring', 'object_detection', 'drowsiness',
  ];
  const entries = await Promise.all(categories.map(async (c) => [c, (await getEffectiveModel(c)).data]));
  return { data: Object.fromEntries(entries), error: null };
}
