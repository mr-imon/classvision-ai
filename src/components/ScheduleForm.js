import React, { useMemo, useState } from 'react';
import { validateScheduleInput } from '../services/scheduleService';

/**
 * Create / edit form for a class schedule.
 *
 * The teacher sets the course, the section, the date and the time window, and
 * picks the expected students. The expected list may be left empty, in which
 * case every registered student of the teacher is expected.
 */

const EMPTY = {
  course_name: '',
  course_code: '',
  class_section: '',
  room: '',
  scheduled_date: '',
  start_time: '10:00',
  end_time: '11:00',
  notes: '',
  late_threshold_seconds: 300,
};

export default function ScheduleForm({
  students = [],
  initialValue = null,
  selectedStudentIds = [],
  onSubmit,
  onCancel,
  onStudentSelectionChange,
  submitting = false,
  error = null,
}) {
  const [form, setForm] = useState(() => ({ ...EMPTY, ...(initialValue || {}) }));
  const [errors, setErrors] = useState({});

  const isEditing = Boolean(initialValue?.id);

  const selectedCount = selectedStudentIds.length;
  const allSelected = students.length > 0 && selectedCount === students.length;

  const bySection = useMemo(() => {
    const groups = new Map();
    students.forEach((student) => {
      const key = student.class_section || 'Unassigned';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(student);
    });
    return Array.from(groups.entries());
  }, [students]);

  function update(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
  }

  function toggleStudent(studentId) {
    if (!onStudentSelectionChange) return;
    const next = selectedStudentIds.includes(studentId)
      ? selectedStudentIds.filter((id) => id !== studentId)
      : [...selectedStudentIds, studentId];
    onStudentSelectionChange(next);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const validation = validateScheduleInput(form);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    if (onSubmit) await onSubmit(form, selectedStudentIds);
  }

  return (
    <form className="card schedule-form" onSubmit={handleSubmit}>
      <div className="schedule-form-header">
        <div>
          <div className="section-title">
            {isEditing ? 'Edit class schedule' : 'Create class schedule'}
          </div>
          <div className="section-subtitle">
            {isEditing
              ? 'Changes apply to future starts of this class.'
              : 'A schedule can be started as a live monitoring session.'}
          </div>
        </div>
        {onCancel && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>

      <div className="schedule-form-grid">
        <label className="schedule-field schedule-field-wide">
          <span>Course name *</span>
          <input
            value={form.course_name}
            onChange={(event) => update('course_name', event.target.value)}
            placeholder="e.g. Computer Vision"
            maxLength={160}
            required
          />
          {errors.course_name && <em className="schedule-field-error">{errors.course_name}</em>}
        </label>

        <label className="schedule-field">
          <span>Course code</span>
          <input
            value={form.course_code}
            onChange={(event) => update('course_code', event.target.value)}
            placeholder="e.g. CSE-401"
            maxLength={40}
          />
        </label>

        <label className="schedule-field">
          <span>Class / section</span>
          <input
            value={form.class_section}
            onChange={(event) => update('class_section', event.target.value)}
            placeholder="e.g. A"
            maxLength={60}
          />
        </label>

        <label className="schedule-field">
          <span>Room</span>
          <input
            value={form.room}
            onChange={(event) => update('room', event.target.value)}
            placeholder="e.g. Lab 3"
            maxLength={60}
          />
        </label>

        <label className="schedule-field">
          <span>Date *</span>
          <input
            type="date"
            value={form.scheduled_date}
            onChange={(event) => update('scheduled_date', event.target.value)}
            required
          />
          {errors.scheduled_date && (
            <em className="schedule-field-error">{errors.scheduled_date}</em>
          )}
        </label>

        <label className="schedule-field">
          <span>Start time *</span>
          <input
            type="time"
            value={form.start_time}
            onChange={(event) => update('start_time', event.target.value)}
            required
          />
          {errors.start_time && <em className="schedule-field-error">{errors.start_time}</em>}
        </label>

        <label className="schedule-field">
          <span>End time *</span>
          <input
            type="time"
            value={form.end_time}
            onChange={(event) => update('end_time', event.target.value)}
            required
          />
          {errors.end_time && <em className="schedule-field-error">{errors.end_time}</em>}
        </label>

        <label className="schedule-field">
          <span>Late after (minutes)</span>
          <input
            type="number"
            min="0"
            max="120"
            value={Math.round((form.late_threshold_seconds || 0) / 60)}
            onChange={(event) =>
              update('late_threshold_seconds', Number(event.target.value || 0) * 60)
            }
          />
          <small>Students arriving later are counted as late, not present.</small>
        </label>
      </div>

      <label className="schedule-field schedule-field-wide">
        <span>Notes</span>
        <textarea
          value={form.notes}
          onChange={(event) => update('notes', event.target.value)}
          placeholder="Optional: topic, materials, special instructions"
          rows={2}
          maxLength={600}
        />
      </label>

      <div className="schedule-roster">
        <div className="schedule-roster-header">
          <div>
            <div className="schedule-section-title">Expected students</div>
            <div className="schedule-section-sub">
              {selectedCount} of {students.length} selected. Leave empty to expect
              everyone.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              onStudentSelectionChange &&
              onStudentSelectionChange(allSelected ? [] : students.map((s) => s.id))
            }
            disabled={students.length === 0}
          >
            {allSelected ? 'Clear all' : 'Select all'}
          </button>
        </div>

        {students.length === 0 ? (
          <div className="attendance-empty">
            No students registered yet. Add them in Face Registry first.
          </div>
        ) : (
          <div className="schedule-roster-groups">
            {bySection.map(([section, sectionStudents]) => (
              <div className="schedule-roster-group" key={section}>
                <div className="schedule-roster-group-title">{section}</div>
                {sectionStudents.map((student) => {
                  const checked = selectedStudentIds.includes(student.id);
                  return (
                    <label className="schedule-roster-item" key={student.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleStudent(student.id)}
                      />
                      <span className="schedule-roster-name">{student.full_name}</span>
                      <span className="schedule-roster-meta">
                        {student.external_id || 'no ID'}
                        {student.seat_label ? ` · ${student.seat_label}` : ''}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <div className="camera-message camera-message-error">{error}</div>}

      <div className="schedule-form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Saving…' : isEditing ? 'Save changes' : 'Create schedule'}
        </button>
      </div>
    </form>
  );
}
