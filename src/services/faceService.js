import { supabase, requireUser } from '../lib/supabase';

/**
 * Face registry service.
 *
 * The recognition itself runs in the browser (see `src/vision`), so this
 * service only deals with storage:
 *
 *  - Supabase keeps the students, the 128-D descriptors, the consent records
 *    and the attendance rows.
 *  - Raw photographs are never uploaded. Only the descriptor and a few
 *    quality numbers are written.
 */

const EMBEDDING_COLUMNS = [
  'id',
  'student_id',
  'embedding',
  'embedding_dim',
  'quality',
  'detection_score',
  'blur',
  'brightness',
  'label',
  'metadata',
  'detector_name',
  'detector_version',
  'recognizer_name',
  'recognizer_version',
  'created_at',
].join(',');

/* ------------------------------------------------------------- Supabase rows */

export async function listFaceEmbeddings({ studentId } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  let query = supabase
    .from('student_face_embeddings')
    .select(`${EMBEDDING_COLUMNS},students(full_name,external_id)`)
    .eq('owner_id', user.id)
    .order('created_at');

  if (studentId) query = query.eq('student_id', studentId);

  const { data, error } = await query;
  return { data: data || [], error };
}

export async function createFaceEmbedding({
  studentId,
  embedding,
  quality,
  detectionScore,
  blur,
  brightness,
  label,
  model,
  metadata,
}) {
  if (!studentId) {
    return { data: null, error: new Error('A student must be selected.') };
  }
  if (!Array.isArray(embedding) || embedding.length !== 128) {
    return {
      data: null,
      error: new Error('Face embedding must contain exactly 128 numbers.'),
    };
  }

  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('student_face_embeddings')
    .insert({
      owner_id: user.id,
      student_id: studentId,
      embedding,
      embedding_dim: embedding.length,
      quality: quality ?? null,
      detection_score: detectionScore ?? null,
      blur: blur ?? null,
      brightness: brightness ?? null,
      label: label || null,
      detector_name: model?.detector || 'YuNet',
      detector_version: model?.detector_version || null,
      recognizer_name: model?.recognizer || 'SFace',
      recognizer_version: model?.recognizer_version || null,
      metadata: metadata || {},
    })
    .select(EMBEDDING_COLUMNS)
    .single();
  return { data, error };
}

export async function deleteFaceEmbedding(embeddingId) {
  const { error } = await supabase
    .from('student_face_embeddings')
    .delete()
    .eq('id', embeddingId);
  return { error };
}

export async function deleteFaceEmbeddingsForStudent(studentId) {
  const { error } = await supabase
    .from('student_face_embeddings')
    .delete()
    .eq('student_id', studentId);
  return { error };
}

/**
 * Build the roster the live monitor matches against: one candidate per
 * stored descriptor, together with the name of the student it belongs to.
 */
export async function listRecognitionCandidates() {
  const { data, error } = await listFaceEmbeddings();
  if (error) return { data: [], error };

  const candidates = data
    .filter((row) => Array.isArray(row.embedding) && row.embedding.length === 128)
    .map((row) => ({
      embedding_id: row.id,
      student_id: row.student_id,
      full_name: row.students?.full_name || null,
      external_id: row.students?.external_id || null,
      embedding: row.embedding,
    }));

  return { data: candidates, error: null };
}
