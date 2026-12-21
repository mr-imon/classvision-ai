import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend
} from 'recharts';
import EngagementChart from '../components/EngagementChart';
import { listSessions } from '../services/sessionService';
import { listSessionResults } from '../services/resultsService';
import { listAttendance, summariseAttendance } from '../services/attendanceService';
import { listStudents } from '../services/studentService';
import { downloadCsv, downloadAttendancePdf } from './AttendanceHistory';

/**
 * Engagement report.
 *
 * The report is built from the real rows the live session produced:
 * `engagement_results` for the indicators, `attendance_records` for the
 * attendance summary. Engagement values are observable indicators; the wording
 * in this report never claims to know a student's mental state.
 */

const COLORS = ['#10b981', '#f59e0b', '#ef4444'];

const PieTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--bg-800)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 14px' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: payload[0].payload.color }}>{payload[0].name}</div>
      <div style={{ fontSize: 13, color: 'var(--text-primary)' }}>{payload[0].value}%</div>
    </div>
  );
};

const BarTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--bg-800)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 14px' }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 800, color: '#3b82f6' }}>{payload[0].value}%</div>
    </div>
  );
};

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

export default function EngagementReport({ onNavigate }) {
  const [activeTab, setActiveTab] = useState('session');
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [results, setResults] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [sessionResult, studentResult] = await Promise.all([
        listSessions({ limit: 50 }),
        listStudents(),
      ]);
      if (cancelled) return;
      const loaded = sessionResult.data || [];
      setSessions(loaded);
      setStudents(studentResult.data || []);
      const withData = loaded.find((session) => session.status === 'completed') || loaded[0];
      if (withData) setSessionId(withData.id);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadSession = useCallback(async (id) => {
    if (!id) {
      setResults([]);
      setAttendance([]);
      return;
    }
    setLoading(true);
    const [resultData, attendanceData] = await Promise.all([
      listSessionResults(id, { limit: 1000 }),
      listAttendance(id),
    ]);
    if (resultData.error) setError(resultData.error.message);
    setResults(resultData.data || []);
    setAttendance(attendanceData.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadSession(sessionId);
  }, [sessionId, loadSession]);

  const currentSession = useMemo(
    () => sessions.find((session) => session.id === sessionId) || null,
    [sessions, sessionId]
  );

  const perStudent = useMemo(() => {
    const grouped = new Map();
    results.forEach((row) => {
      if (!row.student_id) return;
      const entry = grouped.get(row.student_id) || {
        student_id: row.student_id,
        name: row.students?.full_name || 'Unknown student',
        external_id: row.students?.external_id || '—',
        seat_label: row.students?.seat_label || '—',
        scores: [],
        attention: {},
        gaze: {},
        posture: {},
        drowsy: 0,
        phone: 0,
        samples: 0,
      };
      const score = Number(row.engagement_score);
      if (Number.isFinite(score)) entry.scores.push(score);
      if (row.attention_level) entry.attention[row.attention_level] = (entry.attention[row.attention_level] || 0) + 1;
      if (row.gaze_direction) entry.gaze[row.gaze_direction] = (entry.gaze[row.gaze_direction] || 0) + 1;
      if (row.posture) entry.posture[row.posture] = (entry.posture[row.posture] || 0) + 1;
      if (row.drowsy) entry.drowsy += 1;
      if (row.phone_detected) entry.phone += 1;
      entry.samples += 1;
      grouped.set(row.student_id, entry);
    });

    return Array.from(grouped.values())
      .map((entry) => {
        const average = entry.scores.length
          ? entry.scores.reduce((a, b) => a + b, 0) / entry.scores.length
          : 0;
        const top = (counts) => {
          const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
          return best ? best[0] : '—';
        };
        return {
          ...entry,
          average: Math.round(average),
          attention: top(entry.attention),
          gaze: top(entry.gaze),
          posture: top(entry.posture),
          drowsy: entry.samples ? Math.round((entry.drowsy / entry.samples) * 100) : 0,
          phone: entry.samples ? Math.round((entry.phone / entry.samples) * 100) : 0,
          phoneCount: entry.phone,
        };
      })
      .sort((a, b) => b.average - a.average);
  }, [results]);

  const studentBarData = useMemo(
    () =>
      perStudent.map((entry) => ({
        name: (entry.name || '').split(' ')[0] || entry.external_id,
        score: entry.average,
      })),
    [perStudent]
  );

  const timeline = useMemo(() => {
    const buckets = new Map();
    results.forEach((row) => {
      const score = Number(row.engagement_score);
      if (!Number.isFinite(score)) return;
      const key = new Date(row.captured_at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      const bucket = buckets.get(key) || { time: key, values: [] };
      bucket.values.push(score);
      buckets.set(key, bucket);
    });
    return Array.from(buckets.values())
      .sort((a, b) => a.time.localeCompare(b.time))
      .slice(-14)
      .map((bucket) => {
        const avg = bucket.values.reduce((a, b) => a + b, 0) / bucket.values.length;
        return {
          time: bucket.time,
          avg: Math.round(avg),
          high: Math.round(Math.min(100, avg + 8)),
          low: Math.round(Math.max(0, avg - 8)),
        };
      });
  }, [results]);

  const attentionDistribution = useMemo(() => {
    const counts = { High: 0, Medium: 0, Low: 0 };
    results.forEach((row) => {
      if (row.attention_level && counts[row.attention_level] != null) {
        counts[row.attention_level] += 1;
      }
    });
    const total = results.length || 1;
    return [
      { label: 'High', value: Math.round((counts.High / total) * 100), color: COLORS[0] },
      { label: 'Medium', value: Math.round((counts.Medium / total) * 100), color: COLORS[1] },
      { label: 'Low', value: Math.round((counts.Low / total) * 100), color: COLORS[2] },
    ];
  }, [results]);

  const postureData = useMemo(() => {
    const counts = {};
    results.forEach((row) => {
      if (row.posture) counts[row.posture] = (counts[row.posture] || 0) + 1;
    });
    const total = results.length || 1;
    return Object.entries(counts)
      .map(([label, count], index) => ({
        label,
        value: Math.round((count / total) * 100),
        color: COLORS[index % COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [results]);

  const gazeDistribution = useMemo(() => {
    const counts = {};
    results.forEach((row) => {
      if (row.gaze_direction) counts[row.gaze_direction] = (counts[row.gaze_direction] || 0) + 1;
    });
    const total = results.length || 1;
    return Object.entries(counts)
      .map(([direction, count]) => ({
        direction,
        pct: Math.round((count / total) * 100),
        color: COLORS[Math.abs(direction.length) % COLORS.length],
      }))
      .sort((a, b) => b.pct - a.pct);
  }, [results]);

  const summary = useMemo(() => {
    const scores = results.map((row) => Number(row.engagement_score)).filter(Number.isFinite);
    const attendanceSummary = summariseAttendance(attendance, students);
    return {
      avg: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
      highest: scores.length ? Math.round(Math.max(...scores)) : 0,
      lowest: scores.length ? Math.round(Math.min(...scores)) : 0,
      highStudents: perStudent.filter((entry) => entry.average >= 72).length,
      samples: scores.length,
      attendance: attendanceSummary.totals,
    };
  }, [attendance, perStudent, results, students]);

  const insights = useMemo(() => {
    const list = [];
    if (summary.samples === 0) {
      list.push('No engagement samples have been recorded yet.');
      return list;
    }
    list.push(
      `The mean observable engagement indicator over ${summary.samples} samples was ${summary.avg}%.`
    );
    if (summary.highStudents > 0) {
      list.push(
        `${summary.highStudents} of ${perStudent.length} students had an average indicator of 72% or more.`
      );
    }
    const lowAttention = attentionDistribution.find((item) => item.label === 'Low');
    if (lowAttention && lowAttention.value > 0) {
      list.push(
        `${lowAttention.value}% of the samples fell into the "low attention" band. Consider reviewing seating or the teaching pace for this group.`
      );
    }
    const phoneUsers = perStudent.filter((entry) => entry.phoneCount > 0);
    if (phoneUsers.length > 0) {
      list.push(
        `Mobile phone usage was detected for ${phoneUsers.length} student${phoneUsers.length === 1 ? '' : 's'} (${phoneUsers.map((entry) => entry.name).join(', ')}), marking those samples as Not Engaged.`
      );
    }
    const mostCommonGaze = gazeDistribution[0];
    if (mostCommonGaze) {
      list.push(
        `The most frequent gaze direction recorded was "${mostCommonGaze.direction}" (${mostCommonGaze.pct}% of samples).`
      );
    }
    list.push(
      'These are observable measurements (head orientation, gaze proxy, framing quality, eye openness) and must not be read as a statement about a student’s attention or wellbeing.'
    );
    return list;
  }, [attentionDistribution, gazeDistribution, perStudent, summary]);

  const reportPayload = useMemo(
    () => ({
      course_name: currentSession?.course_name || 'Class',
      class_section: currentSession?.metadata?.class_section || null,
      session_date: currentSession?.session_date,
      totals: summary.attendance,
      students: summariseAttendance(attendance, students).rows,
      samples: summary.samples,
      average_engagement: summary.avg,
    }),
    [attendance, currentSession, students, summary]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div className="section-title">Session</div>
          <div className="section-subtitle">Choose a recorded class to report on</div>
        </div>
        <select
          className="schedule-field"
          value={sessionId}
          onChange={(event) => setSessionId(event.target.value)}
          style={{ maxWidth: 340 }}
        >
          <option value="">— select a session —</option>
          {sessions.map((session) => (
            <option key={session.id} value={session.id}>
              {session.course_name || 'Untitled'} · {formatDate(session.session_date)} ·{' '}
              {session.status}
            </option>
          ))}
        </select>
        {sessionId && (
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                downloadCsv(
                  `engagement-${currentSession?.session_date || 'session'}.csv`,
                  [
                    'Student,Student ID,Mean indicator,Attention,Gaze,Posture,Drowsy %,Phone %,Samples',
                    ...perStudent.map((entry) =>
                      [
                        entry.name,
                        entry.external_id,
                        entry.average,
                        entry.attention,
                        entry.gaze,
                        entry.posture,
                        entry.drowsy,
                        entry.phone,
                        entry.samples,
                      ]
                        .map((value) =>
                          /[",\n]/.test(String(value))
                            ? `"${String(value).replace(/"/g, '""')}"`
                            : value
                        )
                        .join(',')
                    ),
                  ].join('\n')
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
                  `attendance-${currentSession?.session_date || 'session'}.pdf`,
                  reportPayload
                )
              }
            >
              ⬇ Export PDF
            </button>
          </>
        )}
      </div>

      {/* Tab switcher */}
      <div className="tab-list" style={{ maxWidth: 500 }}>
        {['session', 'students', 'behaviours', 'summary'].map((t) => (
          <button
            key={t}
            className={`tab-btn ${activeTab === t ? 'active' : ''}`}
            onClick={() => setActiveTab(t)}
            style={{ textTransform: 'capitalize' }}
          >
            {t}
          </button>
        ))}
      </div>

      {error && (
        <div className="card camera-message camera-message-error">{error}</div>
      )}

      {activeTab === 'session' && (
        <>
          <div className="grid-4">
            <div className="metric-card">
              <div className="metric-value">{summary.avg}%</div>
              <div className="metric-label">Mean indicator</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">{summary.highest}%</div>
              <div className="metric-label">Peak sample</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">{summary.lowest}%</div>
              <div className="metric-label">Lowest sample</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">{summary.samples}</div>
              <div className="metric-label">Samples</div>
            </div>
          </div>

          <div className="card">
            <div className="section-header">
              <div>
                <div className="section-title">Engagement timeline</div>
                <div className="section-subtitle">
                  Mean observable indicator per minute of the selected session
                </div>
              </div>
            </div>
            {timeline.length ? (
              <EngagementChart height={260} data={timeline} live={false} />
            ) : (
              <div className="attendance-empty">
                No samples for this session yet.
              </div>
            )}
          </div>

          <div className="card">
            <div className="section-title" style={{ marginBottom: 14 }}>
              Attendance summary
            </div>
            <div className="grid-4">
              {[
                { label: 'Present', value: summary.attendance.present, color: 'var(--accent-success)' },
                { label: 'Late', value: summary.attendance.late, color: 'var(--accent-warning)' },
                { label: 'Absent', value: summary.attendance.absent, color: 'var(--accent-danger)' },
                { label: 'Expected', value: summary.attendance.expected, color: 'var(--accent-primary)' },
              ].map((item) => (
                <div className="metric-card" key={item.label}>
                  <div className="metric-value" style={{ color: item.color }}>
                    {item.value}
                  </div>
                  <div className="metric-label">{item.label}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {activeTab === 'students' && (
        <>
          <div className="card">
            <div className="section-title" style={{ marginBottom: 14 }}>
              Per-student mean indicator
            </div>
            {studentBarData.length ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={studentBarData} margin={{ top: 10, right: 20, left: -20, bottom: 60 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
                    axisLine={false}
                    tickLine={false}
                    angle={-35}
                    textAnchor="end"
                    interval={0}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<BarTooltip />} />
                  <Bar dataKey="score" fill="#3b82f6" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="attendance-empty">No per-student samples for this session.</div>
            )}
          </div>

          <div className="card">
            <div className="section-title" style={{ marginBottom: 14 }}>
              Detailed student report
            </div>
            {perStudent.length === 0 ? (
              <div className="attendance-empty">No students were recognised in this session.</div>
            ) : (
              <div className="attendance-table-wrap">
                <table className="data-table attendance-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>ID</th>
                      <th>Seat</th>
                      <th>Mean indicator</th>
                      <th>Attention</th>
                      <th>Gaze</th>
                      <th>Posture</th>
                      <th>Phone %</th>
                      <th>Samples</th>
                    </tr>
                  </thead>
                  <tbody>
                    {perStudent.map((entry) => (
                      <tr key={entry.student_id}>
                        <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{entry.name}</td>
                        <td>{entry.external_id}</td>
                        <td>{entry.seat_label}</td>
                        <td>{entry.average}%</td>
                        <td>{entry.attention}</td>
                        <td>{entry.gaze}</td>
                        <td>{entry.posture}</td>
                        <td style={{ color: entry.phone > 0 ? 'var(--accent-danger)' : undefined, fontWeight: entry.phone > 0 ? 700 : undefined }}>
                          {entry.phone}%
                        </td>
                        <td>{entry.samples}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === 'behaviours' && (
        <div className="grid-2">
          <div className="card">
            <div className="section-title" style={{ marginBottom: 14 }}>
              Attention distribution
            </div>
            <ResponsiveContainer width="100%" height={240}>
              <PieChart>
                <Pie
                  data={attentionDistribution}
                  dataKey="value"
                  nameKey="label"
                  innerRadius={55}
                  outerRadius={85}
                  paddingAngle={3}
                >
                  {attentionDistribution.map((entry) => (
                    <Cell key={entry.label} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip content={<PieTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="card">
            <div className="section-title" style={{ marginBottom: 14 }}>
              Posture proxy
            </div>
            {postureData.length ? (
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie
                    data={postureData}
                    dataKey="value"
                    nameKey="label"
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={3}
                  >
                    {postureData.map((entry) => (
                      <Cell key={entry.label} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip content={<PieTooltip />} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="attendance-empty">No posture samples recorded.</div>
            )}
          </div>

          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <div className="section-title" style={{ marginBottom: 14 }}>
              Gaze direction distribution
            </div>
            {gazeDistribution.length ? (
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                {gazeDistribution.map((item) => (
                  <div
                    key={item.direction}
                    style={{
                      flex: 1,
                      minWidth: 160,
                      background: 'var(--bg-700)',
                      borderRadius: 'var(--radius-md)',
                      padding: '14px 16px',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {item.direction}
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 800, color: item.color }}>
                        {item.pct}%
                      </span>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${item.pct}%`, background: item.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="attendance-empty">No gaze samples recorded.</div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'summary' && (
        <>
          <div className="card">
            <div className="section-title" style={{ marginBottom: 12 }}>
              Session information
            </div>
            <div className="grid-2">
              {[
                { label: 'Course', value: currentSession?.course_name || '—' },
                { label: 'Code', value: currentSession?.course_code || '—' },
                { label: 'Section', value: currentSession?.metadata?.class_section || '—' },
                { label: 'Room', value: currentSession?.room || '—' },
                { label: 'Date', value: formatDate(currentSession?.session_date) },
                { label: 'Status', value: currentSession?.status || '—' },
                { label: 'Counted', value: `${summary.attendance.present + summary.attendance.late}/${summary.attendance.expected}` },
                { label: 'Samples', value: String(summary.samples) },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '8px 0',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{item.label}</span>
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="section-title" style={{ marginBottom: 12 }}>
              Insights
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 9 }}>
              {insights.map((insight) => (
                <li key={insight} style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                  {insight}
                </li>
              ))}
            </ul>
            {onNavigate && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 14 }}
                onClick={() => onNavigate('attendance-history')}
              >
                Open attendance history
              </button>
            )}
          </div>
        </>
      )}

      {loading && results.length === 0 && sessions.length > 0 && (
        <div className="attendance-empty">Loading session data…</div>
      )}
    </div>
  );
}
