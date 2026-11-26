import { supabase, requireUser } from '../lib/supabase';

/**
 * Biometric consent service.
 *
 * Registering a face embedding is a biometric processing activity, so the
 * thesis workflow requires an informed, revocable consent record before any
 * embedding is written. The consent is stored per student and per consent
 * version, which lets a future version of the consent text ask again.
 */

export const CONSENT_VERSION = 'v1';

export const CONSENT_TEXT = {
  v1: {
    title: 'Informed consent for facial biometric processing',
    body: [
      'The person named below agrees that the teaching team of this class may store a mathematical face descriptor (a 128-dimension SFace embedding) taken from photographs captured in this application.',
      'The descriptor is used only to recognise the person automatically during this class session and to record attendance. Raw photographs are never uploaded to the database and are not retained by this application.',
      'The descriptor is stored under access control limited to the teacher who registered it, together with the class attendance records.',
      'The consent can be withdrawn at any time. Withdrawing it deletes the stored descriptors and stops any further recognition for this person.',
      'Engagement indicators produced from the video are observable measurements (head orientation, gaze proxy, framing quality, eye openness). They are not a clinical or psychological assessment.',
    ],
  },
};

export async function listConsents() {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  const { data, error } = await supabase
    .from('student_consents')
    .select('*')
    .eq('owner_id', user.id)
    .order('created_at', { ascending: false });
  return { data: data || [], error };
}

export async function getConsent(studentId, version = CONSENT_VERSION) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('student_consents')
    .select('*')
    .eq('owner_id', user.id)
    .eq('student_id', studentId)
    .eq('consent_version', version)
    .maybeSingle();
  return { data, error };
}

/**
 * Record (or update) the consent for a student.
 * `granted: false` revokes it.
 */
export async function saveConsent({
  studentId,
  granted,
  subjectName,
  subjectSignature,
  witnessName,
  notes,
  version = CONSENT_VERSION,
}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    owner_id: user.id,
    student_id: studentId,
    consent_version: version,
    granted: Boolean(granted),
    granted_at: granted ? new Date().toISOString() : null,
    revoked_at: granted ? null : new Date().toISOString(),
    subject_name: subjectName || null,
    subject_signature: subjectSignature || null,
    witness_name: witnessName || null,
    notes: notes || null,
  };

  const { data, error } = await supabase
    .from('student_consents')
    .upsert(payload, { onConflict: 'student_id,consent_version' })
    .select('*')
    .single();
  return { data, error };
}

/**
 * Withdraw the consent and delete every stored face descriptor of that
 * student. This is the "right to be forgotten" path required by the
 * privacy section of the thesis.
 */
export async function revokeConsentAndDeleteBiometrics(studentId) {
  const { error: authError } = await requireUser();
  if (authError) return { error: authError };

  const { error: deleteError } = await supabase
    .from('student_face_embeddings')
    .delete()
    .eq('student_id', studentId);
  if (deleteError) return { error: deleteError };

  const { error: consentError } = await saveConsent({
    studentId,
    granted: false,
    notes: 'Consent withdrawn; biometric descriptors deleted.',
  });
  if (consentError) return { error: consentError };

  return { error: null };
}

/**
 * Delete every stored descriptor of the signed-in teacher (privacy control
 * "clear all biometric data").
 */
export async function deleteAllBiometrics() {
  const { user, error: authError } = await requireUser();
  if (authError) return { error: authError };

  const { error } = await supabase
    .from('student_face_embeddings')
    .delete()
    .eq('owner_id', user.id);
  return { error };
}
