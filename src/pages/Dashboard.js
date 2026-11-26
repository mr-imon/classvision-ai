import React, { useCallback, useEffect, useMemo, useState } from 'react';
import MetricCard from '../components/MetricCard';
import EngagementGauge from '../components/EngagementGauge';
import EngagementChart from '../components/EngagementChart';
import AttendanceCounters from '../components/AttendanceCounters';
import AlertFeed from '../components/AlertFeed';
import { listSessions } from '../services/sessionService';
import { listSchedules, scheduleTimestamps } from '../services/scheduleService';
import { listAttendance, summariseAttendance } from '../services/attendanceService';
import { listStudents } from '../services/studentService';
import { listSessionResults } from '../services/resultsService';
import { listAlerts } from '../services/alertService';

/**
 * Teacher dashboard.
 *
 * Every number comes from the teacher's own Supabase rows: the class
 * schedule, the finished sessions, the attendance records, the engagement
 * results and the behaviour alerts. When there is no data yet the page shows
 * an honest empty state instead of a simulated value.
 */

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDuration(start, end) {
  if (!start || !end) return '—';
  const minutes = Math.max(0, Math.round((new Date(end) - new Date(start)) / 60000));
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export default function Dashboard({ onNavigate, liveTarget }) {
  const [sessions, setSessions] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [students, setStudents] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const [sessionResult, scheduleResult, studentResult, alertResult] = await Promise.all([
      listSessions({ limit: 50 }),
      listSchedules(),
      listStudents(),
      listAlerts({ limit: 20 }),
    ]);

    if (sessionResult.error) setError(sessionResult.error.message);
    if (scheduleResult.error) setError(scheduleResult.error.message);

    const loadedSessions = sessionResult.data || [];
    setSessions(loadedSessions);
    setSchedules(scheduleResult.data || []);
    setStudents(studentResult.data || []);
    setAlerts(alertResult.data || []);

    // Attendance and engagement come from the most recent finished session.
    const latest = loadedSessions.find((session) => session.status === 'completed')
      || loadedSessions[0];
    if (latest) {
      const [attendanceResult, resultResult] = await Promise.all([
        listAttendance(latest.id),
        listSessionResults(latest.id, { limit: 500 }),
      ]);
      setAttendance(attendanceResult.data || []);
      setResults(resultResult.data || []);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const upcoming = useMemo(() => {
    const now = Date.now();
    return schedules
      .filter((schedule) => {
        const { start } = scheduleTimestamps(schedule);
        return start && start >= now - 3600000;
      })
      .sort((a, b) => scheduleTimestamps(a).start - scheduleTimestamps(b).start)
      .slice(0, 4);
  }, [schedules]);

  const currentSession = useMemo(
    () => sessions.find((session) => session.status === 'active') || sessions[0] || null,
    [sessions]
  );

  const summary = useMemo(
    () => summariseAttendance(attendance, students),
    [attendance, students]
  );

  const engagementStats = useMemo(() => {
    const scores = results
      .map((row) => Number(row.engagement_score))
      .filter((value) => Number.isFinite(value));
    if (!scores.length) {
      return { average: null, high: 0, medium: 0, low: 0, total: 0 };
    }
    const average = scores.reduce((a, b) => a + b, 0) / scores.length;
    return {
      average: Math.round(average),
      high: scores.filter((score) => score >= 72).length,
      medium: scores.filter((score) => score >= 45 && score < 72).length,
      low: scores.filter((score) => score < 45).length,
      total: scores.length,
    };
  }, [results]);

  const distribution = useMemo(() => {
    const { high, medium, low } = engagementStats;
    const total = high + medium + low || 1;
    return [
      { label: 'High attention', value: Math.round((high / total) * 100), color: 'var(--accent-success)' },
      { label: 'Medium attention', value: Math.round((medium / total) * 100), color: 'var(--accent-warning)' },
      { label: 'Low attention', value: Math.round((low / total) * 100), color: 'var(--accent-danger)' },
    ];
  }, [engagementStats]);

  const timeline = useMemo(() => {
    const buckets = new Map();
    results.forEach((row) => {
      const score = Number(row.engagement_score);
      if (!Number.isFinite(score)) return;
      const key = new Date(row.captured_at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      const bucket = buckets.get(key) || { time: key, avg: 0, count: 0 };
      bucket.avg += score;
      bucket.count += 1;
      buckets.set(key, bucket);
    });
    return Array.from(buckets.values())
      .sort((a, b) => a.time.localeCompare(b.time))
      .slice(-12)
      .map((bucket) => {
        const avg = bucket.avg / bucket.count;
        return { time: bucket.time, avg: Math.round(avg), high: Math.round(avg), low: Math.round(avg) };
      });
  }, [results]);

  const unacknowledged = alerts.filter((alert) => !alert.acknowledged).length;
  const highAlerts = alerts.filter(
    (alert) => !alert.acknowledged && alert.severity === 'high'
  ).length;

  const counters = {
    present: summary.totals.present,
    late: summary.totals.late,
    absent: summary.totals.absent,
    unknown: 0,
    expected: summary.totals.expected,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* ── Session Banner ── */}
      <div className="card fade-in" style={{ padding: '16px 24px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>
              {currentSession?.course_name || 'No class session yet'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
              {currentSession
                ? `${formatDate(currentSession.session_date)} · ${formatTime(
                    currentSession.start_time
                  )} – ${formatTime(currentSession.end_time)}`
                : 'Schedule a class to start monitoring attendance and engagement.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { label: 'Started', val: formatTime(currentSession?.start_time) },
              {
                label: 'Duration',
                val: formatDuration(currentSession?.start_time, currentSession?.end_time),
              },
              {
                label: 'Counted',
                val: `${summary.totals.present + summary.totals.late}/${
                  summary.totals.expected || students.length || '—'
                }`,
              },
            ].map((item) => (
              <div key={item.label} style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{item.val}</div>
                <div
                  style={{
                    fontSize: 10,
                    color: 'var(--text-muted)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                  }}
                >
                  {item.label}
                </div>
              </div>
            ))}
            {currentSession?.status === 'active' ? (
              <span className="badge badge-success" style={{ alignSelf: 'center' }}>
                ● SESSION ACTIVE
              </span>
            ) : (
              <span className="badge badge-info" style={{ alignSelf: 'center' }}>
                {currentSession?.status?.toUpperCase() || 'IDLE'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ── Attendance counters ── */}
      <AttendanceCounters
        counters={counters}
        facesDetected={engagementStats.total}
        averageEngagement={engagementStats.average}
      />

      {/* ── KPI Row ── */}
      <div className="grid-4">
        <MetricCard
          icon="🎯"
          label="Mean engagement indicator"
          value={engagementStats.average ?? '—'}
          unit={engagementStats.average != null ? '%' : ''}
          color="var(--accent-primary)"
          bg="rgba(59,130,246,0.12)"
          subtitle="Observable indicator, not a mental state"
        />
        <MetricCard
          icon="🟢"
          label="High attention samples"
          value={engagementStats.high}
          unit={` / ${engagementStats.total || 0}`}
          color="var(--accent-success)"
          bg="rgba(16,185,129,0.12)"
        />
        <MetricCard
          icon="🔴"
          label="Low attention samples"
          value={engagementStats.low}
          color="var(--accent-danger)"
          bg="rgba(239,68,68,0.12)"
        />
        <MetricCard
          icon="🔔"
          label="Unacknowledged alerts"
          value={unacknowledged}
          color="var(--accent-warning)"
          bg="rgba(245,158,11,0.12)"
          subtitle={`${highAlerts} high severity`}
        />
      </div>

      {/* ── Main 2-col ── */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 20 }}>
        <div className="card fade-in fade-in-delay-1">
          <div className="section-header">
            <div>
              <div className="section-title">📈 Engagement Timeline</div>
              <div className="section-subtitle">
                Mean observable indicator per minute of the latest session
              </div>
            </div>
            {currentSession && (
              <span className="badge badge-primary">{currentSession.status?.toUpperCase()}</span>
            )}
          </div>
          {timeline.length ? (
            <EngagementChart height={220} data={timeline} live={false} />
          ) : (
            <div className="attendance-empty">
              No engagement samples yet. Run a live session to collect them.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            className="card fade-in fade-in-delay-2"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              paddingTop: 20,
            }}
          >
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: 'var(--text-muted)',
                marginBottom: 8,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
              }}
            >
              Overall Indicator
            </div>
            <EngagementGauge
              value={engagementStats.average || 0}
              size={170}
              label="Class Mean"
            />
          </div>

          <div className="card fade-in fade-in-delay-3" style={{ padding: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 12 }}>
              Attention distribution
            </div>
            {distribution.map((item) => (
              <div key={item.label} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {item.label}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: item.color }}>
                    {item.value}%
                  </span>
                </div>
                <div class="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${item.value}%`, background: item.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Bottom 2-col: upcoming classes + alerts ── */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 20 }}>
        <div className="card fade-in fade-in-delay-2">
          <div className="section-header">
            <div>
              <div className="section-title">🗓 Upcoming classes</div>
              <div className="section-subtitle">From your class schedule</div>
            </div>
            {onNavigate && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('class-schedule')}
              >
                Manage schedule
              </button>
            )}
          </div>
          {upcoming.length === 0 ? (
            <div className="attendance-empty">
              No upcoming classes. Create one in the Class Schedule page.
            </div>
          ) : (
            <div className="attendance-history-list">
              {upcoming.map((schedule) => (
                <div className="attendance-history-item" key={schedule.id}>
                  <div className="attendance-history-item-title">
                    {schedule.course_name}
                    {schedule.class_section ? ` · ${schedule.class_section}` : ''}
                  </div>
                  <div className="attendance-history-item-meta">
                    {formatDate(schedule.scheduled_date)} ·{' '}
                    {String(schedule.start_time || '').slice(0, 5)} –{' '}
                    {String(schedule.end_time || '').slice(0, 5)}
                    {schedule.room ? ` · ${schedule.room}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card fade-in fade-in-delay-3">
          <div className="section-header">
            <div>
              <div className="section-title">🔔 Recent Alerts</div>
              <div className="section-subtitle">Behavioural events</div>
            </div>
            {highAlerts > 0 && <span className="badge badge-danger">{highAlerts} HIGH</span>}
          </div>
          <AlertFeed limit={5} alerts={alerts} />
        </div>
      </div>

      {error && (
        <div className="card camera-message camera-message-error">
          {error}
          {loading ? ' Loading…' : ''}
        </div>
      )}
    </div>
  );
}
