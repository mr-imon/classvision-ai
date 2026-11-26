import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ScheduleCard from '../components/ScheduleCard';
import ScheduleForm from '../components/ScheduleForm';
import {
  createSchedule,
  deleteSchedule,
  listScheduleRoster,
  listSchedules,
  setScheduleStudents,
  updateSchedule,
} from '../services/scheduleService';
import { createSessionForSchedule, listSessions } from '../services/sessionService';
import { listStudents } from '../services/studentService';

/**
 * Class schedule management.
 *
 * A teacher builds the timetable here and starts a live monitoring session
 * from one of the classes. Starting a class creates the `class_sessions` row
 * that the attendance records belong to.
 */

export default function ClassSchedule({ onStartLive, liveTarget }) {
  const [schedules, setSchedules] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [scheduleResult, sessionResult, studentResult] = await Promise.all([
      listSchedules(),
      listSessions({ limit: 100 }),
      listStudents(),
    ]);

    if (scheduleResult.error) setError(scheduleResult.error.message);
    if (sessionResult.error) setError(sessionResult.error.message);
    if (studentResult.error) setError(studentResult.error.message);

    setSchedules(scheduleResult.data || []);
    setSessions(sessionResult.data || []);
    setStudents(studentResult.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const sessionsBySchedule = useMemo(() => {
    const map = new Map();
    sessions.forEach((session) => {
      if (session.schedule_id) map.set(session.schedule_id, session);
    });
    return map;
  }, [sessions]);

  const { upcoming, previous } = useMemo(() => {
    const now = Date.now();
    const soon = [];
    const done = [];
    schedules.forEach((schedule) => {
      const key = `${schedule.scheduled_date}T${String(schedule.start_time || '00:00').slice(0, 5)}`;
      const start = new Date(key).getTime();
      if (start >= now - 60 * 60 * 1000) soon.push(schedule);
      else done.push(schedule);
    });
    soon.sort((a, b) =>
      `${a.scheduled_date}${a.start_time}`.localeCompare(`${b.scheduled_date}${b.start_time}`)
    );
    done.sort((a, b) =>
      `${b.scheduled_date}${b.start_time}`.localeCompare(`${a.scheduled_date}${a.start_time}`)
    );
    return { upcoming: soon, previous: done };
  }, [schedules]);

  async function handleSubmit(form, studentIds) {
    setSubmitting(true);
    setError(null);
    setStatus(null);

    const result = editing
      ? await updateSchedule(editing.id, {
          course_name: form.course_name.trim(),
          course_code: form.course_code?.trim() || null,
          class_section: form.class_section?.trim() || null,
          room: form.room?.trim() || null,
          scheduled_date: form.scheduled_date,
          start_time: form.start_time,
          end_time: form.end_time,
          notes: form.notes?.trim() || null,
          late_threshold_seconds: Number(form.late_threshold_seconds || 300),
        })
      : await createSchedule(form, studentIds);

    if (result.error) {
      setError(result.error.message);
      setSubmitting(false);
      return;
    }

    if (editing) {
      // The expected-student list is replaced explicitly on edit.
      const roster = await setScheduleStudents(editing.id, studentIds);
      if (roster.error) setError(roster.error.message);
    }

    setStatus(
      editing ? 'Schedule updated.' : `Schedule "${form.course_name}" created.`
    );
    setShowForm(false);
    setEditing(null);
    setSelectedStudentIds([]);
    setSubmitting(false);
    await load();
  }

  async function handleStart(schedule) {
    setBusyId(schedule.id);
    setError(null);
    try {
      let session = sessionsBySchedule.get(schedule.id);
      if (!session) {
        const created = await createSessionForSchedule(schedule);
        if (created.error) {
          setError(created.error.message);
          setBusyId('');
          return;
        }
        session = created.data;
      }

      // Load the expected roster so the live session knows who to count.
      const roster = await listScheduleRoster(schedule.id);
      const expectedStudents = (roster.data || []).map((row) => row.student);
      const fallback = expectedStudents.length
        ? expectedStudents
        : students;

      if (onStartLive) {
        onStartLive({
          schedule,
          session,
          expectedStudents: fallback,
          scheduleStudentIds: expectedStudents.map((student) => student.id),
        });
      }
    } finally {
      setBusyId('');
    }
  }

  async function handleDelete(schedule) {
    if (
      !window.confirm(
        `Delete the schedule "${schedule.course_name}" on ${schedule.scheduled_date}?`
      )
    ) {
      return;
    }
    setBusyId(schedule.id);
    const { error: deleteError } = await deleteSchedule(schedule.id);
    if (deleteError) setError(deleteError.message);
    else setStatus('Schedule deleted.');
    setBusyId('');
    await load();
  }

  async function handleEdit(schedule) {
    setEditing(schedule);
    setShowForm(true);
    const roster = await listScheduleRoster(schedule.id);
    setSelectedStudentIds((roster.data || []).map((row) => row.student_id));
  }

  return (
    <div className="schedule-page fade-in">
      <div className="camera-status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            className={loading ? 'camera-state-dot' : 'pulse-dot'}
            style={{ background: loading ? 'var(--accent-warning)' : 'var(--accent-success)' }}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              Class schedule · {schedules.length} class{schedules.length === 1 ? '' : 'es'}
            </div>
            <div className="camera-status-endpoint">
              {upcoming.length} upcoming · {previous.length} previous
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={load}
            disabled={loading}
          >
            {loading ? 'Loading…' : '↻ Reload'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setEditing(null);
              setSelectedStudentIds([]);
              setShowForm(true);
            }}
          >
            + New schedule
          </button>
        </div>
      </div>

      {error && (
        <div className="card camera-message camera-message-error" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}
      {status && (
        <div className="card camera-message camera-message-info" style={{ marginBottom: 16 }}>
          {status}
        </div>
      )}

      {showForm && (
        <ScheduleForm
          students={students}
          initialValue={editing}
          selectedStudentIds={selectedStudentIds}
          onStudentSelectionChange={setSelectedStudentIds}
          onSubmit={handleSubmit}
          onCancel={() => {
            setShowForm(false);
            setEditing(null);
            setSelectedStudentIds([]);
          }}
          submitting={submitting}
        />
      )}

      <div className="schedule-section">
        <div className="section-header">
          <div className="section-title">Upcoming classes</div>
          <div className="section-subtitle">
            Start live monitoring directly from a scheduled class.
          </div>
        </div>

        {loading && schedules.length === 0 ? (
          <div className="card attendance-empty">Loading schedule…</div>
        ) : upcoming.length === 0 ? (
          <div className="card attendance-empty">
            No upcoming classes. Create a schedule to plan your next session.
          </div>
        ) : (
          upcoming.map((schedule) => (
            <ScheduleCard
              key={schedule.id}
              schedule={schedule}
              session={sessionsBySchedule.get(schedule.id)}
              onStart={handleStart}
              onEdit={handleEdit}
              onDelete={handleDelete}
              busy={busyId === schedule.id}
            />
          ))
        )}
      </div>

      <div className="schedule-section">
        <div className="section-header">
          <div className="section-title">Previous classes</div>
          <div className="section-subtitle">Past timetable entries and their sessions.</div>
        </div>

        {previous.length === 0 ? (
          <div className="card attendance-empty">No previous classes yet.</div>
        ) : (
          previous.map((schedule) => (
            <ScheduleCard
              key={schedule.id}
              schedule={schedule}
              session={sessionsBySchedule.get(schedule.id)}
              onStart={handleStart}
              onEdit={handleEdit}
              onDelete={handleDelete}
              busy={busyId === schedule.id}
            />
          ))
        )}
      </div>

      {liveTarget?.schedule && (
        <div className="card camera-help" style={{ marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
            Ready to monitor
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
            <strong>{liveTarget.schedule.course_name}</strong> on{' '}
            {liveTarget.schedule.scheduled_date}. Open <strong>Live Monitor</strong> to
            pick a camera and start recognition. Attendance is only recorded while
            that session is running.
          </div>
        </div>
      )}
    </div>
  );
}
