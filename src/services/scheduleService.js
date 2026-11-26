import { supabase, requireUser } from '../lib/supabase';

/**
 * Class schedule service.
 *
 * A schedule describes *when* a class happens and *who* is expected. When a
 * teacher starts a schedule, the app creates a `class_sessions` row that
 * points back at it; every attendance row then belongs to that session.
 */

const SCHEDULE_COLUMNS = [
  'id',
  'owner_id',
  'course_name',
  'course_code',
  'class_section',
  'room',
  'scheduled_date',
  'start_time',
  'end_time',
  'status',
  'notes',
  'late_threshold_seconds',
  'created_at',
  'updated_at',
].join(',');

function toMinutes(value) {
  if (!value) return 0;
  const [hours, minutes] = String(value).split(':');
  return Number(hours || 0) * 60 + Number(minutes || 0);
}

export function scheduleTimestamps(schedule) {
  // Return the scheduled start/end as epoch milliseconds (local time).
  if (!schedule?.scheduled_date) return { start: null, end: null };
  const [hours, minutes] = String(schedule.start_time || '00:00').split(':');
  const [endHours, endMinutes] = String(schedule.end_time || '00:00').split(':');
  const start = new Date(`${schedule.scheduled_date}T${hours || '00'}:${minutes || '00'}:00`);
  const end = new Date(`${schedule.scheduled_date}T${endHours || '00'}:${endMinutes || '00'}:00`);
  return { start: start.getTime(), end: end.getTime() };
}

export function isScheduleUpcoming(schedule) {
  const { start } = scheduleTimestamps(schedule);
  return start ? start > Date.now() : false;
}

export function validateScheduleInput(input) {
  const errors = {};
  if (!input.course_name || !input.course_name.trim()) {
    errors.course_name = 'Course name is required.';
  }
  if (!input.scheduled_date) {
    errors.scheduled_date = 'Pick a date for the class.';
  }
  if (!input.start_time) {
    errors.start_time = 'Start time is required.';
  }
  if (!input.end_time) {
    errors.end_time = 'End time is required.';
  }
  if (input.start_time && input.end_time && toMinutes(input.end_time) <= toMinutes(input.start_time)) {
    errors.end_time = 'End time must be after the start time.';
  }
  return errors;
}

export async function createSchedule(schedule, studentIds = []) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: null, error: authError };

  const payload = {
    owner_id: user.id,
    course_name: schedule.course_name.trim(),
    course_code: schedule.course_code?.trim() || null,
    class_section: schedule.class_section?.trim() || null,
    room: schedule.room?.trim() || null,
    scheduled_date: schedule.scheduled_date,
    start_time: schedule.start_time,
    end_time: schedule.end_time,
    status: schedule.status || 'scheduled',
    notes: schedule.notes?.trim() || null,
    late_threshold_seconds:
      schedule.late_threshold_seconds != null ? Number(schedule.late_threshold_seconds) : 300,
  };

  const { data, error } = await supabase
    .from('class_schedules')
    .insert(payload)
    .select(SCHEDULE_COLUMNS)
    .single();

  if (error) return { data: null, error };
  const roster = await setScheduleStudents(data.id, studentIds);
  if (roster.error) return { data, error: roster.error };
  return { data, error: null };
}

export async function listSchedules({ from, to, status, limit = 200 } = {}) {
  const { user, error: authError } = await requireUser();
  if (authError) return { data: [], error: authError };

  let query = supabase
    .from('class_schedules')
    .select(SCHEDULE_COLUMNS)
    .eq('owner_id', user.id)
    .order('scheduled_date', { ascending: true })
    .order('start_time', { ascending: true })
    .limit(limit);

  if (from) query = query.gte('scheduled_date', from);
  if (to) query = query.lte('scheduled_date', to);
  if (status) query = query.eq('status', status);

  const { data, error } = await query;
  return { data: data || [], error };
}

export async function getSchedule(scheduleId) {
  const { data, error } = await supabase
    .from('class_schedules')
    .select(SCHEDULE_COLUMNS)
    .eq('id', scheduleId)
    .maybeSingle();
  return { data, error };
}

export async function updateSchedule(scheduleId, updates) {
  const payload = { ...updates, updated_at: new Date().toISOString() };
  const { data, error } = await supabase
    .from('class_schedules')
    .update(payload)
    .eq('id', scheduleId)
    .select(SCHEDULE_COLUMNS)
    .single();
  return { data, error };
}

export async function deleteSchedule(scheduleId) {
  const { error } = await supabase.from('class_schedules').delete().eq('id', scheduleId);
  return { error };
}

/**
 * Replace the expected-student list of a schedule.
 * The roster is stored in `class_schedule_students` so the schedule and the
 * student records stay properly related.
 */
export async function setScheduleStudents(scheduleId, studentIds) {
  const { error: deleteError } = await supabase
    .from('class_schedule_students')
    .delete()
    .eq('schedule_id', scheduleId);
  if (deleteError) return { data: null, error: deleteError };

  const unique = Array.from(new Set((studentIds || []).filter(Boolean)));
  if (unique.length === 0) return { data: [], error: null };

  const { data, error } = await supabase
    .from('class_schedule_students')
    .insert(unique.map((studentId) => ({ schedule_id: scheduleId, student_id: studentId })))
    .select('id,schedule_id,student_id');
  return { data: data || [], error };
}

export async function listScheduleStudents(scheduleId) {
  const { data, error } = await supabase
    .from('class_schedule_students')
    .select('id,schedule_id,student_id,students(id,full_name,external_id,seat_label,class_section)')
    .eq('schedule_id', scheduleId);
  return { data: data || [], error };
}

/**
 * Load the expected students of a schedule together with the full student
 * records. Used to build the live-session roster.
 */
export async function listScheduleRoster(scheduleId) {
  const { data, error } = await listScheduleStudents(scheduleId);
  if (error) return { data: [], error };
  return {
    data: data
      .map((row) => ({ ...row, student: row.students }))
      .filter((row) => row.student),
    error: null,
  };
}
