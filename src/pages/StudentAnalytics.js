import React, { useCallback, useEffect, useMemo, useState } from 'react';
import EngagementGauge from '../components/EngagementGauge';
import {
  RadarChart, Radar, PolarGrid, PolarAngleAxis, ResponsiveContainer, Tooltip
} from 'recharts';
import { listSessions } from '../services/sessionService';
import { listSessionResults } from '../services/resultsService';
import { listAttendance } from '../services/attendanceService';
import { listStudents } from '../services/studentService';

/**
 * Per-student analysis.
 *
 * The cards are built from the real `engagement_results` rows of a recorded
 * session, joined with the attendance record so a teacher can see both the
 * engagement indicator and the attendance status of each student.
 */

function StudentCard({ student, onClick, selected }) {
  const scoreColor =
    student.engagementScore >= 72
      ? '#10b981'
      : student.engagementScore >= 45
      ? '#f59e0b'
      : '#ef4444';

  return (
    <div
      className={`student-card ${selected ? 'selected' : ''} fade-in`}
      onClick={() => onClick(student)}
    >
      {(student.drowsy || student.phoneDetected > 0 || student.attendanceStatus === 'absent') && (
        <div style={{ position: 'absolute', top: 10, right: 10 }}>
          <div
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: 'var(--accent-warning)',
              animation: 'pulse-dot 1.5s infinite',
            }}
          />
        </div>
      )}
      <div className="student-avatar" style={{ borderColor: scoreColor }}>
        {(student.full_name || '?').charAt(0)}
      </div>
      <div className="student-name">{student.full_name}</div>
      <div className="student-status">
        {student.external_id || '—'}
        {student.seat_label ? ` · ${student.seat_label}` : ''}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginTop: 8,
          alignItems: 'center',
        }}
      >
        <span style={{ fontSize: 20, fontWeight: 800, color: scoreColor }}>
          {student.samples ? `${student.engagementScore}%` : '—'}
        </span>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 999,
            background: `${scoreColor}20`,
            color: scoreColor,
          }}
        >
          {student.attentionLevel || 'No data'}
        </span>
      </div>
      <div className="engagement-mini-bar">
        <div
          className="engagement-mini-fill"
          style={{ width: `${student.engagementScore}%`, background: scoreColor }}
        />
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
        {student.attendanceStatus && (
          <span
            className={`badge badge-${student.attendanceStatus === 'present' ? 'success' : student.attendanceStatus === 'late' ? 'warning' : 'danger'}`}
            style={{ fontSize: 9 }}
          >
            {student.attendanceStatus}
          </span>
        )}
        {student.drowsy > 0 && <span className="badge badge-warning" style={{ fontSize: 9 }}>😴</span>}
        {student.phoneDetected > 0 && (
          <span className="badge badge-danger" style={{ fontSize: 9 }}>
            📱 Not Engaged
          </span>
        )}
        {!student.faceVisible && student.samples > 0 && (
          <span className="badge badge-info" style={{ fontSize: 9 }}>🔍</span>
        )}
      </div>
    </div>
  );
}

function RadarTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'var(--bg-800)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px' }}>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{payload[0].payload.metric}</div>
      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--accent-primary)' }}>
        {payload[0].value}
      </div>
    </div>
  );
}

export default function StudentAnalytics() {
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [results, setResults] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [sortBy, setSortBy] = useState('score');
  const [filter, setFilter] = useState('all');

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
    setResults(resultData.data || []);
    setAttendance(attendanceData.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadSession(sessionId);
  }, [sessionId, loadSession]);

  const cards = useMemo(() => {
    const grouped = new Map();
    students.forEach((student) => {
      grouped.set(student.id, {
        id: student.id,
        full_name: student.full_name,
        external_id: student.external_id,
        seat_label: student.seat_label,
        scores: [],
        attentionCounts: {},
        gazeCounts: {},
        postureCounts: {},
        drowsy: 0,
        phoneDetected: 0,
        faceInvisible: 0,
        samples: 0,
        engagementScore: 0,
        attentionLevel: 'No data',
      });
    });

    results.forEach((row) => {
      if (!row.student_id) return;
      const entry = grouped.get(row.student_id);
      if (!entry) return;
      const score = Number(row.engagement_score);
      if (Number.isFinite(score)) entry.scores.push(score);
      if (row.attention_level) {
        entry.attentionCounts[row.attention_level] =
          (entry.attentionCounts[row.attention_level] || 0) + 1;
      }
      if (row.gaze_direction) {
        entry.gazeCounts[row.gaze_direction] = (entry.gazeCounts[row.gaze_direction] || 0) + 1;
      }
      if (row.posture) {
        entry.postureCounts[row.posture] = (entry.postureCounts[row.posture] || 0) + 1;
      }
      if (row.drowsy) entry.drowsy += 1;
      if (row.phone_detected) entry.phoneDetected += 1;
      if (row.face_visible === false) entry.faceInvisible += 1;
      entry.samples += 1;
    });

    const attendanceByStudent = new Map(
      attendance.map((row) => [row.student_id, row.status])
    );

    return Array.from(grouped.values()).map((entry) => {
      const average = entry.scores.length
        ? entry.scores.reduce((a, b) => a + b, 0) / entry.scores.length
        : 0;
      const top = (counts) => {
        const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
        return best ? best[0] : '—';
      };
      return {
        ...entry,
        engagementScore: Math.round(average),
        attentionLevel: top(entry.attentionCounts),
        gaze: top(entry.gazeCounts),
        posture: top(entry.postureCounts),
        attendanceStatus: attendanceByStudent.get(entry.id) || null,
      };
    });
  }, [attendance, results, students]);

  const sorted = useMemo(() => {
    const filtered = cards.filter((card) => {
      if (filter === 'high') return card.engagementScore >= 72 && card.samples > 0;
      if (filter === 'medium')
        return card.engagementScore >= 45 && card.engagementScore < 72 && card.samples > 0;
      if (filter === 'low') return card.engagementScore < 45 && card.samples > 0;
      if (filter === 'alerts')
        return (
          card.attendanceStatus === 'absent' ||
          card.drowsy > 0 ||
          card.phoneDetected > 0
        );
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') return a.full_name.localeCompare(b.full_name);
      if (sortBy === 'seat')
        return String(a.seat_label || '').localeCompare(String(b.seat_label || ''));
      return b.engagementScore - a.engagementScore;
    });
  }, [cards, filter, sortBy]);

  useEffect(() => {
    if (!selected && sorted.length) setSelected(sorted[0]);
    if (selected && !cards.some((card) => card.id === selected.id)) {
      setSelected(sorted[0] || null);
    }
  }, [cards, selected, sorted]);

  const radarData = useMemo(() => {
    if (!selected) return [];
    const map = (counts, value) => {
      const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      return best ? value : 30;
    };
    return [
      { metric: 'Attention', value: map(selected.attentionCounts, 90) },
      { metric: 'Gaze', value: map(selected.gazeCounts, 90) },
      { metric: 'Posture', value: map(selected.postureCounts, 90) },
      { metric: 'Alertness', value: selected.samples ? Math.max(30, 90 - selected.drowsy * 10) : 30 },
      { metric: 'Samples', value: Math.min(90, selected.samples * 9) },
      { metric: 'Overall', value: selected.engagementScore },
    ];
  }, [selected]);

  const detailStats = useMemo(() => {
    if (!selected) return [];
    return [
      { label: 'Mean indicator', value: selected.samples ? `${selected.engagementScore}%` : '—' },
      { label: 'Samples', value: String(selected.samples) },
      { label: 'Attention', value: selected.attentionLevel },
      { label: 'Gaze', value: selected.gaze || '—' },
      { label: 'Posture proxy', value: selected.posture || '—' },
      { label: 'Attendance', value: selected.attendanceStatus || '—' },
      { label: 'Drowsy samples', value: String(selected.drowsy) },
      { label: 'Mobile phone events', value: String(selected.phoneDetected) },
      { label: 'Not visible', value: String(selected.faceInvisible) },
    ];
  }, [selected]);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 20, alignItems: 'start' }}>
      <div>
        <div className="card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="section-title">Session</div>
            <div className="section-subtitle">Choose the recorded class to analyse</div>
          </div>
          <select
            value={sessionId}
            onChange={(event) => setSessionId(event.target.value)}
            style={{
              background: 'var(--bg-900)', border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)', color: 'var(--text-primary)',
              fontFamily: 'inherit', fontSize: 12, padding: '8px 10px', maxWidth: 280,
            }}
          >
            <option value="">— select a session —</option>
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.course_name || 'Untitled'} · {session.status}
              </option>
            ))}
          </select>
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="section-header">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[
                { key: 'all', label: 'All' },
                { key: 'high', label: 'High' },
                { key: 'medium', label: 'Medium' },
                { key: 'low', label: 'Low' },
                { key: 'alerts', label: '⚠️ Alerts' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  className={`btn btn-sm ${filter === tab.key ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setFilter(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value)}
              style={{
                background: 'var(--bg-900)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)', color: 'var(--text-primary)',
                fontFamily: 'inherit', fontSize: 12, padding: '7px 10px',
              }}
            >
              <option value="score">Sort: Score</option>
              <option value="name">Sort: Name</option>
              <option value="seat">Sort: Seat</option>
            </select>
          </div>

          {loading && cards.length === 0 ? (
            <div className="attendance-empty">Loading…</div>
          ) : sorted.length === 0 ? (
            <div className="attendance-empty">
              No students match this filter for the selected session.
            </div>
          ) : (
            <div className="student-grid">
              {sorted.map((student) => (
                <StudentCard
                  key={student.id}
                  student={student}
                  onClick={setSelected}
                  selected={selected?.id === student.id}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <div style={{ position: 'sticky', top: 20 }}>
        <div className="card">
          {!selected ? (
            <div className="attendance-empty">Select a student to see their detail.</div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
                <div className="student-avatar" style={{ width: 52, height: 52, fontSize: 20 }}>
                  {(selected.full_name || '?').charAt(0)}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>{selected.full_name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {selected.external_id || '—'}
                    {selected.seat_label ? ` · ${selected.seat_label}` : ''}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
                <EngagementGauge value={selected.engagementScore} size={150} label="Mean indicator" />
              </div>

              <div className="section-title" style={{ marginBottom: 10 }}>
                Detection details
              </div>
              <div className="grid-2" style={{ gap: 10 }}>
                {detailStats.map((stat) => (
                  <div
                    key={stat.label}
                    style={{
                      background: 'var(--bg-700)', borderRadius: 'var(--radius-sm)',
                      padding: '10px 12px', border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{stat.label}</div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>{stat.value}</div>
                  </div>
                ))}
              </div>

              <div className="section-title" style={{ margin: '16px 0 8px' }}>
                Indicator profile
              </div>
              <ResponsiveContainer width="100%" height={220}>
                <RadarChart data={radarData} outerRadius="70%">
                  <PolarGrid stroke="rgba(255,255,255,0.08)" />
                  <PolarAngleAxis
                    dataKey="metric"
                    tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
                  />
                  <Tooltip content={<RadarTooltip />} />
                  <Radar
                    dataKey="value"
                    stroke="#3b82f6"
                    fill="#3b82f6"
                    fillOpacity={0.25}
                  />
                </RadarChart>
              </ResponsiveContainer>

              <div className="camera-help" style={{ marginTop: 12 }}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                  These values are observable measurements derived from the video
                  (head orientation, gaze proxy, framing quality, eye openness).
                  They describe what the camera saw — not a student&apos;s mental
                  state.
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
