import { supabase, requireUser } from '../lib/supabase';

export async function getMyProfile() {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  return { data, error, user };
}

export async function getProfileById(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  return { data, error };
}

export async function upsertMyProfile(profile) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    id: user.id,
    email: user.email,
    ...profile,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('profiles')
    .upsert(payload, { onConflict: 'id' })
    .select()
    .single();

  return { data, error };
}

export async function updateMyProfile(updates) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('profiles')
    .update(updates)
    .eq('id', user.id)
    .select()
    .single();

  return { data, error };
}

export async function uploadAvatar(file) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const ext = (file.name || 'png').split('.').pop();
  const path = `${user.id}/avatar-${Date.now()}.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from('avatars')
    .upload(path, file, { upsert: true });

  if (uploadError) return { data: null, error: uploadError };

  const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
  return { data: { path, publicUrl: pub?.publicUrl }, error: null };
}
