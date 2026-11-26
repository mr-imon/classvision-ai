import { supabase, requireUser } from '../lib/supabase';

/**
 * Student service.
 *
 * A student is a person enrolled by the teacher. `external_id` is the unique
 * student ID used by the institute; `class_section` is the section (for
 * example "A" or "CSE-401-B"). The database enforces uniqueness of
 * `external_id` per owner, so a duplicate registration is rejected by
 * Postgres rather than by a race in the browser.
 */

export async function createStudent(student) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    owner_id: user.id,
    full_name: student.full_name?.trim(),
    external_id: student.external_id?.trim() || null,
    seat_label: student.seat_label?.trim() || null,
    class_section: student.class_section?.trim() || null,
    email: student.email?.trim() || null,
  };

  const { data, error } = await supabase
    .from('students')
    .insert(payload)
    .select('*')
    .single();
  return { data, error };
}

export async function listStudents({ activeOnly = true } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  let query = supabase.from('students').select('*').eq('owner_id', user.id).order('full_name');
  if (activeOnly) query = query.eq('is_active', true);
  const { data, error } = await query;
  return { data: data || [], error };
}

export async function getStudent(studentId) {
  const { data, error } = await supabase
    .from('students')
    .select('*')
    .eq('id', studentId)
    .maybeSingle();
  return { data, error };
}

/**
 * Check whether a student ID is already taken. Used by the registration form
 * to warn before the insert is attempted.
 */
export async function findStudentByExternalId(externalId) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };
  if (!externalId) return { data: null, error: null };

  const { data, error } = await supabase
    .from('students')
    .select('*')
    .eq('owner_id', user.id)
    .eq('external_id', externalId.trim())
    .maybeSingle();
  return { data, error };
}

export async function updateStudent(studentId, updates) {
  const { data, error } = await supabase
    .from('students')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', studentId)
    .select()
    .single();
  return { data, error };
}

export async function deleteStudent(studentId) {
  const { error } = await supabase.from('students').delete().eq('id', studentId);
  return { error };
}

export async function attachStudentToSession({ sessionId, studentId, seatLabel, present = true }) {
  const { data, error } = await supabase
    .from('session_students')
    .upsert(
      { session_id: sessionId, student_id: studentId, seat_label: seatLabel, present },
      { onConflict: 'session_id,student_id' }
    )
    .select('*, student:students(*)')
    .single();
  return { data, error };
}

export async function listSessionStudents(sessionId) {
  const { data, error } = await supabase
    .from('session_students')
    .select('*, student:students(*)')
    .eq('session_id', sessionId)
    .order('seat_label');
  return { data: data || [], error };
}

export async function updateSessionStudentState({ sessionId, studentId, latestState, latestEngagementScore, latestAttentionLevel }) {
  const { data, error } = await supabase
    .from('session_students')
    .update({
      latest_state: latestState,
      latest_engagement_score: latestEngagementScore,
      latest_attention_level: latestAttentionLevel,
      updated_at: new Date().toISOString(),
    })
    .eq('session_id', sessionId)
    .eq('student_id', studentId)
    .select()
    .single();
  return { data, error };
}
