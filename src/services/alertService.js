import { supabase, requireUser } from '../lib/supabase';

export async function createAlert(alert) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    owner_id: user.id,
    event_time: alert.event_time || new Date().toISOString(),
    acknowledged: false,
    ...alert,
  };

  const { data, error } = await supabase.from('behavior_alerts').insert(payload).select().single();
  return { data, error };
}

export async function listAlerts({ sessionId, severity, acknowledged, limit = 100 } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  let query = supabase
    .from('behavior_alerts')
    .select('*, student:students(*)')
    .eq('owner_id', user.id)
    .order('event_time', { ascending: false })
    .limit(limit);

  if (sessionId) query = query.eq('session_id', sessionId);
  if (severity) query = query.eq('severity', severity);
  if (typeof acknowledged === 'boolean') query = query.eq('acknowledged', acknowledged);

  const { data, error } = await query;
  return { data: data || [], error };
}

export async function acknowledgeAlert(alertId) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('behavior_alerts')
    .update({
      acknowledged: true,
      acknowledged_at: new Date().toISOString(),
      acknowledged_by: user.id,
    })
    .eq('id', alertId)
    .select()
    .single();
  return { data, error };
}

export async function acknowledgeAllAlerts({ sessionId } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  let query = supabase
    .from('behavior_alerts')
    .update({ acknowledged: true, acknowledged_at: new Date().toISOString(), acknowledged_by: user.id })
    .eq('owner_id', user.id)
    .eq('acknowledged', false);

  if (sessionId) query = query.eq('session_id', sessionId);
  const { data, error } = await query.select();
  return { data: data || [], error };
}
