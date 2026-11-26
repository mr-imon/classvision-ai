import React from 'react';
import { scheduleTimestamps } from '../services/scheduleService';

/**
 * One row of the class timetable.
 */

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeRange(schedule) {
  const start = String(schedule.start_time || '').slice(0, 5);
  const end = String(schedule.end_time || '').slice(0, 5);
  if (!start && !end) return '—';
  return `${start || '—'} – ${end || '—'}`;
}

export default function ScheduleCard({
  schedule,
  session = null,
  onStart,
  onEdit,
  onDelete,
  onOpenAttendance,
  busy = false,
}) {
  const { start } = scheduleTimestamps(schedule);
  const isPast = start ? start < Date.now() : false;
  const hasSession = Boolean(session);
  const sessionActive = session?.status === 'active';

  return (
    <div className={`card schedule-card${isPast ? ' schedule-card-past' : ''}`}>
      <div className="schedule-card-time">
        <div className="schedule-card-date">{formatDate(schedule.scheduled_date)}</div>
        <div className="schedule-card-hours">{formatTimeRange(schedule)}</div>
      </div>

      <div className="schedule-card-main">
        <div className="schedule-card-title">
          {schedule.course_name}
          {schedule.course_code && (
            <span className="schedule-card-code">· {schedule.course_code}</span>
          )}
        </div>
        <div className="schedule-card-meta">
          {schedule.class_section && <span>Section {schedule.class_section}</span>}
          {schedule.room && <span>Room {schedule.room}</span>}
          {schedule.status && <span className="schedule-card-status">{schedule.status}</span>}
        </div>
        {schedule.notes && <div className="schedule-card-notes">{schedule.notes}</div>}
      </div>

      <div className="schedule-card-actions">
        {sessionActive ? (
          <span className="badge badge-success">Session active</span>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onStart && onStart(schedule)}
            disabled={busy}
          >
            {busy ? 'Starting…' : '▶ Start live monitoring'}
          </button>
        )}
        {hasSession && onOpenAttendance && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onOpenAttendance(session)}
          >
            Attendance
          </button>
        )}
        {onEdit && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onEdit(schedule)}
            disabled={busy}
          >
            Edit
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => onDelete(schedule)}
            disabled={busy}
          >
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
