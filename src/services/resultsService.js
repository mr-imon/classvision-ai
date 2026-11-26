import { supabase, requireUser } from '../lib/supabase';

// Results / "rezultaion": engagement snapshots, summaries, report outputs

export async function saveEngagementResult(result) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    owner_id: user.id,
    captured_at: result.captured_at || new Date().toISOString(),
    ...result,
  };

  const { data, error } = await supabase.from('engagement_results').insert(payload).select().single();
  return { data, error };
}

export async function saveEngagementResultsBatch(results) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const rows = results.map((r) => ({
    owner_id: user.id,
    captured_at: r.captured_at || new Date().toISOString(),
    ...r,
  }));

  const { data, error } = await supabase.from('engagement_results').insert(rows).select();
  return { data: data || [], error };
}

export async function listSessionResults(sessionId, { studentId, from, to, limit = 500 } = {}) {
  let query = supabase
    .from('engagement_results')
    .select('*')
    .eq('session_id', sessionId)
    .order('captured_at', { ascending: false })
    .limit(limit);

  if (studentId) query = query.eq('student_id', studentId);
  if (from) query = query.gte('captured_at', from);
  if (to) query = query.lte('captured_at', to);

  const { data, error } = await query;
  return { data: data || [], error };
}

/** Alias used by the live session report. */
export async function listEngagementResults(sessionId, options = {}) {
  return listSessionResults(sessionId, options);
}

export async function getLatestStudentResults(sessionId) {
  const { data, error } = await supabase
    .from('latest_session_student_results')
    .select('*')
    .eq('session_id', sessionId);
  return { data: data || [], error };
}

export async function upsertSessionResultSummary(sessionId, summary) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('session_result_summaries')
    .upsert(
      {
        session_id: sessionId,
        owner_id: user.id,
        generated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...summary,
      },
      { onConflict: 'session_id' }
    )
    .select()
    .single();

  return { data, error };
}

export async function getSessionResultSummary(sessionId) {
  const { data, error } = await supabase
    .from('session_result_summaries')
    .select('*')
    .eq('session_id', sessionId)
    .maybeSingle();
  return { data, error };
}

export async function listResultSummaries({ limit = 50 } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  const { data, error } = await supabase
    .from('session_result_summaries')
    .select('*, session:class_sessions(*)')
    .eq('owner_id', user.id)
    .order('generated_at', { ascending: false })
    .limit(limit);

  return { data: data || [], error };
}

// Compute a lightweight summary from loaded result rows (client-side helper)
export function computeResultSummary(rows = []) {
  if (!rows.length) {
    return { avg_engagement: 0, max_engagement: 0, min_engagement: 0, high_count: 0, medium_count: 0, low_count: 0 };
  }
  const scores = rows.map((r) => Number(r.engagement_score)).filter((n) => Number.isFinite(n));
  const avg = scores.reduce((a, b) => a + b, 0) / (scores.length || 1);
  return {
    avg_engagement: Number(avg.toFixed(2)),
    max_engagement: Math.max(...scores),
    min_engagement: Math.min(...scores),
    high_count: scores.filter((s) => s >= 75).length,
    medium_count: scores.filter((s) => s >= 50 && s < 75).length,
    low_count: scores.filter((s) => s < 50).length,
  };
}
