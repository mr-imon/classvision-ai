import { supabase, requireUser } from '../lib/supabase';

/**
 * Attendance service.
 *
 * The recognition runs in the browser and produces attendance *events*; this
 * service persists them under the signed-in teacher's own RLS policies.
 *
 * The `attendance_records` table has a UNIQUE (session_id, student_id)
 * constraint, so an upsert is the only way a record can be written. That is
 * the database-level guarantee that a student is counted exactly once per
 * class session, no matter how many frames or cameras saw them.
 */

const ATTENDANCE_COLUMNS = [
  'id',
  'session_id',
  'student_id',
  'owner_id',
  'status',
  'source',
  'first_detected_at',
  'marked_at',
  'late_by_seconds',
  'similarity',
  'detection_count',
  'camera_id',
  'notes',
  'created_at',
  'updated_at',
  'students(id,full_name,external_id,seat_label,class_section)',
].join(',');

const AUDIT_COLUMNS = [
  'id',
  'attendance_id',
  'session_id',
  'student_id',
  'action',
  'previous_status',
  'new_status',
  'reason',
  'actor_id',
  'created_at',
  'students(id,full_name,external_id)',
].join(',');

const RECOGNITION_COLUMNS = [
  'id',
  'session_id',
  'student_id',
  'camera_id',
  'label',
  'similarity',
  'is_unknown',
  'bbox',
  'engagement_score',
  'attention_level',
  'head_pose',
  'gaze_direction',
  'posture',
  'face_visible',
  'drowsy',
  'indicators',
  'captured_at',
].join(',');

/* ------------------------------------------------------------- attendance */

export async function listAttendance(sessionId) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  const { data, error } = await supabase
    .from('attendance_records')
    .select(ATTENDANCE_COLUMNS)
    .eq('owner_id', user.id)
    .eq('session_id', sessionId)
    .order('marked_at', { ascending: true });
  return { data: data || [], error };
}

/**
 * Write (or update) one attendance row.
 *
 * `onConflict: 'session_id,student_id'` turns the insert into an upsert, so
 * replaying the same event stream can never create a second row.
 */
export async function upsertAttendance(record) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    session_id: record.session_id,
    student_id: record.student_id,
    owner_id: user.id,
    status: record.status || 'present',
    source: record.source || 'auto',
    first_detected_at: record.first_detected_at || null,
    marked_at: record.marked_at || new Date().toISOString(),
    late_by_seconds: Number(record.late_by_seconds || 0),
    similarity: record.similarity ?? null,
    detection_count: Number(record.detection_count || 1),
    camera_id: record.camera_id || null,
    notes: record.notes || null,
  };

  const { data, error } = await supabase
    .from('attendance_records')
    .upsert(payload, { onConflict: 'session_id,student_id' })
    .select(ATTENDANCE_COLUMNS)
    .single();
  return { data, error };
}

/**
 * A teacher's manual correction. Every correction is written to
 * `attendance_audit` so the change is traceable.
 */
export async function correctAttendance({ sessionId, studentId, status, reason }) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data: existing, error: readError } = await supabase
    .from('attendance_records')
    .select('id,status')
    .eq('session_id', sessionId)
    .eq('student_id', studentId)
    .maybeSingle();

  if (readError) return { data: null, error: readError };

  const previousStatus = existing?.status || null;

  const { data, error } = await supabase
    .from('attendance_records')
    .upsert(
      {
        session_id: sessionId,
        student_id: studentId,
        owner_id: user.id,
        status,
        source: 'manual',
        marked_at: new Date().toISOString(),
        notes: reason || null,
      },
      { onConflict: 'session_id,student_id' }
    )
    .select(ATTENDANCE_COLUMNS)
    .single();

  if (error) return { data: null, error };

  const { error: auditError } = await supabase.from('attendance_audit').insert({
    attendance_id: data.id,
    session_id: sessionId,
    student_id: studentId,
    owner_id: user.id,
    action: existing ? 'update' : 'create',
    previous_status: previousStatus,
    new_status: status,
    reason: reason || null,
    actor_id: user.id,
  });
  if (auditError) return { data, error: auditError };

  return { data, error: null };
}

export async function listAttendanceAudit(sessionId) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  const { data, error } = await supabase
    .from('attendance_audit')
    .select(AUDIT_COLUMNS)
    .eq('owner_id', user.id)
    .eq('session_id', sessionId)
    .order('created_at', { ascending: false });
  return { data: data || [], error };
}

/* --------------------------------------------------------- recognition log */

/**
 * Store recognition events. Rows are append-only: the live stream can contain
 * thousands of events, so only the interesting ones are persisted (one per
 * confirmed identity per camera per second).
 */
export async function logRecognitionEvents(events) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };
  if (!events || events.length === 0) return { data: [], error: null };

  const rows = events
    .filter((event) => event && event.session_id && event.student_id)
    .map((event) => ({
      session_id: event.session_id,
      student_id: event.student_id,
      owner_id: user.id,
      camera_id: event.camera_id || null,
      label: event.full_name || null,
      similarity: event.similarity ?? null,
      is_unknown: Boolean(event.is_unknown),
      bbox: event.bbox || null,
      engagement_score: event.engagement_score ?? null,
      attention_level: event.attention_level || null,
      head_pose: event.head_pose || null,
      gaze_direction: event.gaze_direction || null,
      posture: event.posture || null,
      face_visible: event.face_visible ?? null,
      drowsy: Boolean(event.drowsy),
      indicators: event.indicators || {},
      captured_at: event.captured_at || new Date().toISOString(),
    }));

  if (rows.length === 0) return { data: [], error: null };

  const { data, error } = await supabase.from('recognition_logs').insert(rows).select('id');
  return { data: data || [], error };
}

export async function listRecognitionLogs(sessionId, { limit = 500 } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  const { data, error } = await supabase
    .from('recognition_logs')
    .select(RECOGNITION_COLUMNS)
    .eq('owner_id', user.id)
    .eq('session_id', sessionId)
    .order('captured_at', { ascending: false })
    .limit(limit);
  return { data: data || [], error };
}

/* ------------------------------------------------------------------ report */

export async function saveSessionReport(sessionId, report) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('class_sessions')
    .update({
      final_report: report,
      total_students: report?.totals?.expected ?? null,
      present_students: report?.totals?.present ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', sessionId)
    .eq('owner_id', user.id)
    .select()
    .single();
  return { data, error };
}

/**
 * Build the attendance summary for a session: present / absent / late /
 * unknown counts plus a per-student table.
 */
export function summariseAttendance(attendance, expectedStudents = []) {
  const rows = (attendance || []).map((row) => ({
    student_id: row.student_id,
    full_name: row.students?.full_name || 'Unknown student',
    external_id: row.students?.external_id || null,
    seat_label: row.students?.seat_label || null,
    status: row.status,
    source: row.source,
    first_detected_at: row.first_detected_at,
    marked_at: row.marked_at,
    late_by_seconds: row.late_by_seconds || 0,
    similarity: row.similarity,
    detection_count: row.detection_count || 0,
    camera_id: row.camera_id,
  }));

  const byId = new Map(rows.map((row) => [row.student_id, row]));

  const expected = expectedStudents.map((student) => {
    const existing = byId.get(student.id);
    return (
      existing || {
        student_id: student.id,
        full_name: student.full_name,
        external_id: student.external_id,
        seat_label: student.seat_label,
        status: 'absent',
        source: 'auto',
        first_detected_at: null,
        marked_at: null,
        late_by_seconds: 0,
        similarity: null,
        detection_count: 0,
        camera_id: null,
      }
    );
  });

  const present = expected.filter((row) => row.status === 'present').length;
  const late = expected.filter((row) => row.status === 'late').length;
  const absent = expected.filter((row) => row.status === 'absent').length;
  const excused = expected.filter((row) => row.status === 'excused').length;

  return {
    rows: expected,
    totals: {
      expected: expected.length,
      present,
      late,
      absent,
      excused,
      marked: present + late + excused,
    },
  };
}
