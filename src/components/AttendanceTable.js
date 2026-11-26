import React, { useMemo, useState } from 'react';

/**
 * Attendance roster for one session.
 *
 * The table shows what the system detected and lets the teacher correct it.
 * Every correction is written to `attendance_audit`, so the original
 * automatic decision stays visible in the audit trail.
 */

const STATUS_TONE = {
  present: 'badge-success',
  late: 'badge-warning',
  absent: 'badge-danger',
  excused: 'badge-info',
};

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString();
}

function formatDuration(seconds) {
  if (!seconds) return '—';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
  }
  return `${minutes}m ${rest}s`;
}

export default function AttendanceTable({
  rows = [],
  expectedStudents = [],
  onCorrect,
  loading = false,
  auditTrail = [],
  showAudit = false,
}) {
  const [filter, setFilter] = useState('all');
  const [editing, setEditing] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const merged = useMemo(() => {
    const byId = new Map(rows.map((row) => [row.student_id, row]));
    const expected = expectedStudents.map((student) => ({
      student_id: student.id,
      full_name: student.full_name,
      external_id: student.external_id,
      seat_label: student.seat_label,
      class_section: student.class_section,
      status: 'absent',
      source: 'auto',
      detection_count: 0,
      late_by_seconds: 0,
    }));
    const extra = rows
      .filter((row) => !expectedStudents.some((student) => student.id === row.student_id))
      .map((row) => ({ ...row, class_section: null }));
    return [...expected, ...extra].map((row) => byId.get(row.student_id) || row);
  }, [rows, expectedStudents]);

  const filtered = useMemo(() => {
    if (filter === 'all') return merged;
    return merged.filter((row) => row.status === filter);
  }, [merged, filter]);

  const counts = useMemo(() => {
    const result = { present: 0, late: 0, absent: 0, excused: 0 };
    merged.forEach((row) => {
      if (result[row.status] != null) result[row.status] += 1;
    });
    return result;
  }, [merged]);

  async function submitCorrection(status) {
    if (!editing) return;
    setBusy(true);
    try {
      if (onCorrect) {
        await onCorrect({
          studentId: editing.student_id,
          status,
          reason: reason.trim(),
        });
      }
      setEditing(null);
      setReason('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card attendance-card">
      <div className="attendance-header">
        <div>
          <div className="section-title">Attendance roster</div>
          <div className="section-subtitle">
            {merged.length} expected student{merged.length === 1 ? '' : 's'} · counted once
            per session
          </div>
        </div>
        <div className="attendance-filters">
          {['all', 'present', 'late', 'absent'].map((value) => (
            <button
              key={value}
              type="button"
              className={`btn btn-sm ${filter === value ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFilter(value)}
            >
              {value === 'all'
                ? `All (${merged.length})`
                : `${value[0].toUpperCase()}${value.slice(1)} (${
                    counts[value] || 0
                  })`}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="attendance-empty">Loading attendance…</div>
      ) : filtered.length === 0 ? (
        <div className="attendance-empty">
          No students match this filter. Start a live session to detect arrivals
          automatically.
        </div>
      ) : (
        <div className="attendance-table-wrap">
          <table className="data-table attendance-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Student ID</th>
                <th>Section</th>
                <th>Status</th>
                <th>First seen</th>
                <th>Late by</th>
                <th>Similarity</th>
                <th>Source</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.student_id}>
                  <td>
                    <div className="attendance-student-name">
                      {row.full_name || 'Unknown student'}
                    </div>
                    {row.seat_label && (
                      <div className="attendance-student-meta">{row.seat_label}</div>
                    )}
                  </td>
                  <td>{row.external_id || '—'}</td>
                  <td>{row.class_section || '—'}</td>
                  <td>
                    <span className={`badge ${STATUS_TONE[row.status] || 'badge-info'}`}>
                      {row.status}
                    </span>
                  </td>
                  <td>{formatTime(row.first_detected_at)}</td>
                  <td>{row.status === 'late' ? formatDuration(row.late_by_seconds) : '—'}</td>
                  <td>
                    {row.similarity != null ? row.similarity.toFixed(3) : '—'}
                  </td>
                  <td>
                    <span
                      className={`badge ${row.source === 'manual' ? 'badge-info' : 'badge-success'}`}
                    >
                      {row.source === 'manual' ? 'manual' : 'auto'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setEditing(editing?.student_id === row.student_id ? null : row);
                        setReason('');
                      }}
                      disabled={busy}
                    >
                      {editing?.student_id === row.student_id ? 'Cancel' : 'Correct'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {editing && (
            <div className="attendance-correct">
              <div className="attendance-correct-title">
                Correct attendance for <strong>{editing.full_name}</strong>
              </div>
              <div className="attendance-correct-actions">
                {['present', 'late', 'absent', 'excused'].map((status) => (
                  <button
                    key={status}
                    type="button"
                    className={`btn btn-sm ${editing.status === status ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => submitCorrection(status)}
                    disabled={busy}
                  >
                    Mark {status}
                  </button>
                ))}
              </div>
              <input
                className="attendance-correct-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Reason (stored in the audit trail)"
                maxLength={500}
              />
            </div>
          )}
        </div>
      )}

      {showAudit && auditTrail.length > 0 && (
        <div className="attendance-audit">
          <div className="attendance-audit-title">Audit trail</div>
          {auditTrail.map((entry) => (
            <div className="attendance-audit-row" key={entry.id}>
              <span className="attendance-audit-time">{formatTime(entry.created_at)}</span>
              <span>
                {entry.students?.full_name || entry.student_id}:{' '}
                {entry.previous_status || '—'} → {entry.new_status}
              </span>
              {entry.reason && <span className="attendance-audit-reason">“{entry.reason}”</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
