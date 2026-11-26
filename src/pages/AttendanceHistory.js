import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AttendanceCounters from '../components/AttendanceCounters';
import AttendanceTable from '../components/AttendanceTable';
import { listSessions } from '../services/sessionService';
import { listAttendance, listAttendanceAudit, summariseAttendance } from '../services/attendanceService';
import { listStudents } from '../services/studentService';

/**
 * Attendance history.
 *
 * Every finished session is listed with its present / absent / late counts.
 * A teacher can open one session, correct a row (the correction is audited)
 * and export the result as CSV or PDF.
 */

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString();
}

function csvEscape(value) {
  if (value == null) return '';
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildAttendanceCsv(report) {
  const header = [
    'Student name',
    'Student ID',
    'Status',
    'First detected',
    'Late by (s)',
    'Similarity',
    'Detections',
    'Source',
  ];
  const rows = (report.students || []).map((row) => [
    row.full_name,
    row.external_id,
    row.status,
    row.first_detected_at ? new Date(row.first_detected_at).toISOString() : '',
    row.late_by_seconds || 0,
    row.similarity != null ? Number(row.similarity).toFixed(4) : '',
    row.detection_count || 0,
    row.source,
  ]);
  return [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n');
}

export function downloadCsv(filename, csv) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * A dependency-free PDF writer.
 *
 * The thesis only needs a simple, printable table, so a minimal PDF 1.4 file
 * is generated directly instead of pulling a 300 kB library into the bundle.
 */
export function downloadAttendancePdf(filename, report) {
  const lines = [
    'ClassVision AI - Class attendance report',
    `Course: ${report.course_name || '-'}${report.class_section ? ` (Section ${report.class_section})` : ''}`,
    `Date: ${report.session_date || '-'}`,
    `Generated: ${new Date().toLocaleString()}`,
    '',
    `Expected: ${report.totals.expected}   Present: ${report.totals.present}   Late: ${report.totals.late}   Absent: ${report.totals.absent}`,
    '',
    'Student                     ID           Status   First seen',
    '-------------------------------------------------------',
  ];

  (report.students || []).forEach((row) => {
    const name = (row.full_name || '').slice(0, 26).padEnd(27, ' ');
    const id = (row.external_id || '-').slice(0, 12).padEnd(13, ' ');
    const status = (row.status || '-').slice(0, 8).padEnd(9, ' ');
    const seen = row.first_detected_at ? formatTime(row.first_detected_at) : '-';
    lines.push(`${name}${id}${status}${seen}`);
  });

  lines.push('');
  lines.push(
    'Engagement values are observable indicators (head pose, gaze proxy, framing quality,'
  );
  lines.push('eye openness). They are not psychological or clinical assessments.');

  const encoder = new TextEncoder();
  const streamParts = [];
  const push = (text) => {
    const bytes = encoder.encode(text);
    streamParts.push(bytes);
  };

  const escapePdf = (text) =>
    text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  push('BT\n/F1 9 Tf\n12 TL\n40 800 Td\n');
  lines.forEach((line, index) => {
    if (index > 0) push('T*\n');
    push(`(${escapePdf(line)}) Tj\n`);
  });
  push('ET\n');

  const content = streamParts.map((part) => String.fromCharCode(...part)).join('');
  const contentBytes = encoder.encode(content);

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    `<< /Length ${contentBytes.length} >>\nstream\n${content}endstream`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((value) => {
    pdf += `${String(value).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function AttendanceHistory({ onNavigate }) {
  const [sessions, setSessions] = useState([]);
  const [students, setStudents] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [attendance, setAttendance] = useState([]);
  const [audit, setAudit] = useState([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [sessionResult, studentResult] = await Promise.all([
        listSessions({ limit: 100 }),
        listStudents(),
      ]);
      if (cancelled) return;
      if (sessionResult.error) setError(sessionResult.error.message);
      setSessions(sessionResult.data || []);
      setStudents(studentResult.data || []);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDetail = useCallback(async (sessionId) => {
    if (!sessionId) return;
    setDetailLoading(true);
    const [attendanceResult, auditResult] = await Promise.all([
      listAttendance(sessionId),
      listAttendanceAudit(sessionId),
    ]);
    setAttendance(attendanceResult.data || []);
    setAudit(auditResult.data || []);
    setDetailLoading(false);
  }, []);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
    else {
      setAttendance([]);
      setAudit([]);
    }
  }, [selectedId, loadDetail]);

  const selectedSession = useMemo(
    () => sessions.find((session) => session.id === selectedId) || null,
    [sessions, selectedId]
  );

  const summary = useMemo(
    () => summariseAttendance(attendance, students),
    [attendance, students]
  );

  const report = useMemo(() => {
    if (!selectedSession) return null;
    return {
      course_name: selectedSession.course_name,
      class_section: selectedSession.metadata?.class_section || null,
      session_date: selectedSession.session_date,
      totals: summary.totals,
      students: summary.rows,
    };
  }, [selectedSession, summary]);

  const counters = useMemo(
    () => ({
      present: summary.totals.present,
      late: summary.totals.late,
      absent: summary.totals.absent,
      unknown: 0,
      expected: summary.totals.expected,
    }),
    [summary]
  );

  return (
    <div className="attendance-history fade-in">
      <div className="camera-status-bar">
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Attendance history</div>
          <div className="camera-status-endpoint">
            {sessions.length} session{sessions.length === 1 ? '' : 's'} recorded
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onNavigate && onNavigate('class-schedule')}
        >
          Class schedule
        </button>
      </div>

      {error && (
        <div className="card camera-message camera-message-error" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}

      <div className="attendance-history-layout">
        <div className="card attendance-history-list">
          <div className="section-header">
            <div className="section-title">Sessions</div>
          </div>
          {loading ? (
            <div className="attendance-empty">Loading…</div>
          ) : sessions.length === 0 ? (
            <div className="attendance-empty">
              No sessions yet. Run a class from the Class Schedule page.
            </div>
          ) : (
            sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                className={`attendance-history-item ${selectedId === session.id ? 'active' : ''}`}
                onClick={() => setSelectedId(session.id)}
              >
                <div className="attendance-history-item-title">
                  {session.course_name || 'Untitled class'}
                </div>
                <div className="attendance-history-item-meta">
                  {formatDate(session.session_date)} · {session.status}
                </div>
                <div className="attendance-history-item-meta">
                  {session.present_students ?? 0}/{session.total_students ?? '—'} counted
                </div>
              </button>
            ))
          )}
        </div>

        <div className="attendance-history-detail">
          {!selectedSession ? (
            <div className="card attendance-empty">
              Select a session to see its attendance report.
            </div>
          ) : (
            <>
              <AttendanceCounters counters={counters} />

              <div className="card" style={{ marginTop: 16 }}>
                <div className="section-header">
                  <div className="section-title">
                    {selectedSession.course_name || 'Untitled class'}
                  </div>
                  <div className="section-subtitle">
                    {formatDate(selectedSession.session_date)} ·{' '}
                    {formatTime(selectedSession.start_time)} –{' '}
                    {formatTime(selectedSession.end_time)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      downloadCsv(
                        `attendance-${selectedSession.session_date || 'session'}.csv`,
                        buildAttendanceCsv(report)
                      )
                    }
                  >
                    ⬇ Export CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      downloadAttendancePdf(
                        `attendance-${selectedSession.session_date || 'session'}.pdf`,
                        report
                      )
                    }
                  >
                    ⬇ Export PDF
                  </button>
                </div>
              </div>

              <div style={{ marginTop: 16 }}>
                <AttendanceTable
                  rows={attendance}
                  expectedStudents={students}
                  loading={detailLoading}
                  auditTrail={audit}
                  showAudit={audit.length > 0}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
