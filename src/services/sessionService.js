import { supabase, requireUser } from '../lib/supabase';
import { scheduleTimestamps } from './scheduleService';

/**
 * Class session service.
 *
 * A `class_sessions` row is the *live* counterpart of a `class_schedules`
 * row. The schedule says "CSE-401 runs 10:00-11:00 on 2026-01-14"; the
 * session says "the teacher actually ran it, here is the attendance".
 */


const SESSION_COLUMNS = [
  'id',
  'owner_id',
  'schedule_id',
  'course_name',
  'course_code',
  'teacher_name',
  'room',
  'session_date',
  'start_time',
  'end_time',
  'status',
  'total_students',
  'present_students',
  'camera_ids',
  'late_threshold_seconds',
  'final_report',
  'metadata',
  'created_at',
  'updated_at',
].join(',');

export async function createSession(session) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    owner_id: user.id,
    status: session.status || 'scheduled',
    ...session,
  };

  const { data, error } = await supabase
    .from('class_sessions')
    .insert(payload)
    .select(SESSION_COLUMNS)
    .single();
  return { data, error };
}

/**
 * Create the live session for a schedule. The session keeps a reference to
 * the schedule so the history can be traced back to the timetable.
 */
export async function createSessionForSchedule(schedule, extra = {}) {
  const { start, end } = scheduleTimestamps(schedule);
  return createSession({
    schedule_id: schedule.id,
    course_name: schedule.course_name,
    course_code: schedule.course_code,
    teacher_name: extra.teacher_name || null,
    room: schedule.room,
    session_date: schedule.scheduled_date,
    start_time: start ? new Date(start).toISOString() : null,
    end_time: end ? new Date(end).toISOString() : null,
    status: 'scheduled',
    late_threshold_seconds: schedule.late_threshold_seconds ?? 300,
    camera_ids: extra.camera_ids || [],
    metadata: {
      class_section: schedule.class_section || null,
      notes: schedule.notes || null,
    },
  });
}

export async function listSessions({ status, limit = 50 } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  let query = supabase
    .from('class_sessions')
    .select(SESSION_COLUMNS)
    .eq('owner_id', user.id)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  return { data: data || [], error };
}

export async function getSessionById(sessionId) {
  const { data, error } = await supabase
    .from('class_sessions')
    .select(SESSION_COLUMNS)
    .eq('id', sessionId)
    .maybeSingle();
  return { data, error };
}

export async function updateSession(sessionId, updates) {
  const { data, error } = await supabase
    .from('class_sessions')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', sessionId)
    .select(SESSION_COLUMNS)
    .single();
  return { data, error };
}

export async function startSession(sessionId, { cameraIds = [] } = {}) {
  return updateSession(sessionId, {
    status: 'active',
    start_time: new Date().toISOString(),
    camera_ids: cameraIds,
  });
}

export async function endSession(sessionId, { presentStudents = null, totalStudents = null } = {}) {
  return updateSession(sessionId, {
    status: 'completed',
    end_time: new Date().toISOString(),
    ...(presentStudents != null ? { present_students: presentStudents } : {}),
    ...(totalStudents != null ? { total_students: totalStudents } : {}),
  });
}

export async function deleteSession(sessionId) {
  const { error } = await supabase.from('class_sessions').delete().eq('id', sessionId);
  return { error };
}

export async function getActiveSession() {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const { data, error } = await supabase
    .from('class_sessions')
    .select(SESSION_COLUMNS)
    .eq('owner_id', user.id)
    .eq('status', 'active')
    .order('start_time', { ascending: false })
    .limit(1)
    .maybeSingle();
  return { data, error };
}

/**
 * Split a list of sessions into "upcoming" and "previous" using the
 * scheduled end time, so a teacher sees the timetable rather than a raw
 * creation-date list.
 */
/**
 * Create a schedule-free "quick session" so Live Monitoring can start any
 * time without first visiting Class Schedule.
 */
export async function createAdHocSession({ courseName = '', courseLabel = '' } = {}) {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = now.toTimeString().slice(0, 5);
  const label =
    courseName.trim() ||
    courseLabel.trim() ||
    `Quick Session — ${now.toLocaleDateString()} ${timeStr}`;
  return createSession({
    course_name: label,
    course_code: null,
    teacher_name: null,
    room: null,
    session_date: dateStr,
    start_time: now.toISOString(),
    end_time: null,
    status: 'scheduled',
    late_threshold_seconds: 0,
    camera_ids: [],
    schedule_id: null,
    metadata: { ad_hoc: true },
  });
}

export function splitSessionsByTime(sessions, reference = Date.now()) {
  const upcoming = [];
  const previous = [];

  (sessions || []).forEach((session) => {
    const start = session.start_time ? new Date(session.start_time).getTime() : null;
    const end = session.end_time ? new Date(session.end_time).getTime() : null;
    const latest = end || start || 0;
    if (latest && latest >= reference) {
      upcoming.push(session);
    } else {
      previous.push(session);
    }
  });

  upcoming.sort((a, b) => {
    const left = a.start_time ? new Date(a.start_time).getTime() : 0;
    const right = b.start_time ? new Date(b.start_time).getTime() : 0;
    return left - right;
  });
  previous.sort((a, b) => {
    const left = a.start_time ? new Date(a.start_time).getTime() : 0;
    const right = b.start_time ? new Date(b.start_time).getTime() : 0;
    return right - left;
  });

  return { upcoming, previous };
}
