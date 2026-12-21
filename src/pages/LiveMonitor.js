import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AttendanceCounters from '../components/AttendanceCounters';
import AttendanceTable from '../components/AttendanceTable';
import CameraFeed from '../components/CameraFeed';
import FaceMatrix from '../components/FaceMatrix';
import RecognitionOverlay from '../components/RecognitionOverlay';
import ToggleSwitch from '../components/ToggleSwitch';
import useFaceEngine from '../hooks/useFaceEngine';
import useLiveRecognition from '../hooks/useLiveRecognition';
import { correctAttendance, listAttendanceAudit, saveSessionReport } from '../services/attendanceService';
import { createAdHocSession, endSession, startSession } from '../services/sessionService';

/**
 * Live Monitor.
 *
 * The browser opens the camera, the face pipeline runs in the page and
 * Supabase stores the result. There is no server process to start.
 *
 * Flow:
 *   Start → a session row is created (or reused) and set to *active* →
 *   every frame is matched against the registered students → confirmed
 *   students are written to `attendance_records` exactly once → Stop ends
 *   the session and stores the report.
 */

const DEFAULT_THRESHOLD = 0.363;
const DEFAULT_CONFIRM_FRAMES = 3;

function formatDuration(startIso, endIso) {
  if (!startIso) return '—';
  const ms = (endIso ? new Date(endIso) : new Date()) - new Date(startIso);
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function buildReport({ session, attendance, expectedStudents, counters }) {
  const expected = expectedStudents.length
    ? expectedStudents.length
    : attendance.length;
  const present = attendance.filter((row) => row.status === 'present').length;
  const late = attendance.filter((row) => row.status === 'late').length;
  const absent = Math.max(0, expected - present - late);

  return {
    generated_at: new Date().toISOString(),
    session_id: session?.id || null,
    course_name: session?.course_name || 'Ad-hoc Session',
    session_date: session?.session_date || new Date().toISOString().slice(0, 10),
    session_started_at: session?.start_time || null,
    session_ended_at: new Date().toISOString(),
    session_duration: formatDuration(session?.start_time),
    totals: {
      expected,
      present,
      late,
      absent,
      marked: present + late,
    },
    average_engagement:
      counters.averageEngagement != null
        ? Math.round(counters.averageEngagement * 100) / 100
        : null,
    students: attendance.map((row) => ({
      student_id: row.student_id,
      full_name: row.students?.full_name || null,
      external_id: row.students?.external_id || null,
      status: row.status,
      first_detected_at: row.first_detected_at,
      marked_at: row.marked_at,
      similarity: row.similarity,
    })),
    note:
      'Engagement numbers are observable indicators (head orientation, gaze proxy, ' +
      'framing quality, eye openness). They are not psychological assessments.',
  };
}

export default function LiveMonitor({ liveTarget }) {
  const { engine, status: engineStatus, error: engineError } = useFaceEngine();

  const [session, setSession] = useState(liveTarget?.session || null);
  const [label, setLabel] = useState('');
  const [showDetections, setShowDetections] = useState(true);
  const [showMatrix, setShowMatrix] = useState(true);
  const [phoneDetection, setPhoneDetection] = useState(true);
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [confirmFrames, setConfirmFrames] = useState(DEFAULT_CONFIRM_FRAMES);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [report, setReport] = useState(null);
  const [auditTrail, setAuditTrail] = useState([]);
  const [videoEl, setVideoEl] = useState(null);

  // Ref forwarded to CameraFeed so FaceMatrix can grab the raw video element.
  const cameraRef = useRef(null);

  const expectedStudents = useMemo(
    () => liveTarget?.expectedStudents || [],
    [liveTarget]
  );
  const sessionId = session?.id || null;

  const recognition = useLiveRecognition({
    engine: engine.current,
    sessionId,
    threshold: Number(threshold),
    confirmFrames: Number(confirmFrames),
    phoneDetection,
    scheduledStart: liveTarget?.schedule?.scheduled_date
      ? new Date(
          `${liveTarget.schedule.scheduled_date}T${String(
            liveTarget.schedule.start_time || '00:00'
          ).slice(0, 5)}:00`
        )
      : null,
    lateThresholdSeconds: liveTarget?.schedule?.late_threshold_seconds ?? 0,
  });

  const {
    running,
    faces,
    phones,
    attendance,
    counters,
    rosterSize,
    handleFrame,
    start,
    stop,
  } = recognition;

  useEffect(() => {
    if (liveTarget?.session) {
      setSession(liveTarget.session);
      setLabel(liveTarget.schedule?.course_name || '');
    }
  }, [liveTarget]);

  // The engine is loaded asynchronously; the loop can only run once it is.
  const engineReady = engineStatus === 'ready';
  const frameRef = useRef(handleFrame);
  frameRef.current = handleFrame;
  const onFrame = useCallback((image) => {
    frameRef.current(image);
  }, []);

  // Poll the camera ref for the live video element (available once camera starts).
  useEffect(() => {
    const timer = setInterval(() => {
      const el = cameraRef.current?.getVideoElement?.();
      setVideoEl((previous) => (el !== previous ? el : previous));
    }, 500);
    return () => clearInterval(timer);
  }, []);

  /* --------------------------------------------------------------- controls */

  const handleStart = useCallback(async () => {
    setBusy(true);
    setActionError(null);
    setReport(null);

    try {
      let active = session;
      if (!active?.id) {
        const { data, error } = await createAdHocSession({ courseName: label });
        if (error) throw error;
        active = data;
        setSession(data);
      }

      // The database only accepts automatic attendance for an active session.
      const { error: startError } = await startSession(active.id, {
        cameraIds: ['browser'],
      });
      if (startError) throw startError;

      const started = await start(active.id);
      if (!started) {
        await endSession(active.id);
        return;
      }
      setSession((previous) => ({ ...previous, status: 'active' }));
    } catch (error) {
      setActionError(error?.message || 'Could not start the monitoring session.');
    } finally {
      setBusy(false);
    }
  }, [label, session, start]);

  const handleStop = useCallback(async () => {
    setBusy(true);
    setActionError(null);
    try {
      await stop();

      const finalReport = buildReport({
        session,
        attendance,
        expectedStudents,
        counters,
      });
      if (session?.id) {
        await saveSessionReport(session.id, finalReport);
        await endSession(session.id, {
          presentStudents: finalReport.totals.present + finalReport.totals.late,
          totalStudents: finalReport.totals.expected,
        });
        setSession((previous) => ({
          ...previous,
          status: 'completed',
          end_time: new Date().toISOString(),
        }));
      }
      setReport(finalReport);
    } catch (error) {
      setActionError(error?.message || 'Could not finish the session.');
    } finally {
      setBusy(false);
    }
  }, [attendance, counters, expectedStudents, session, stop]);

  const handleCorrect = useCallback(
    async ({ studentId, status, reason }) => {
      if (!sessionId) return;
      const { error } = await correctAttendance({
        sessionId,
        studentId,
        status,
        reason,
      });
      if (error) {
        setActionError(error.message);
        return;
      }
      const { data: audit } = await listAttendanceAudit(sessionId);
      setAuditTrail(audit || []);
    },
    [sessionId]
  );

  /* ---------------------------------------------------------------- overlay */

  const overlayFaces = useMemo(
    () =>
      faces.map((face) => ({
        bbox: face.box,
        confirmed: face.matched,
        full_name: face.full_name,
        external_id: face.external_id,
        similarity: face.similarity,
        engagement_score: face.engagement?.engagement_score ?? null,
        head_pose: face.engagement?.head_pose || null,
        gaze_direction: face.engagement?.gaze_direction || null,
        phone_detected: Boolean(face.engagement?.phone_detected),
        engaged: face.engagement?.engaged ?? true,
        engagement_status: face.engagement?.engagement_status || null,
      })),
    [faces]
  );

  const phoneAlertStudents = useMemo(
    () =>
      faces
        .filter((face) => face.engagement?.phone_detected)
        .map((face) => (face.matched ? face.full_name || face.student_id : 'Unknown student')),
    [faces]
  );

  const sessionLabel = session?.course_name || label || 'Live Monitoring';
  const counterProps = {
    present: counters.present,
    late: counters.late,
    absent: Math.max(
      0,
      (expectedStudents.length || counters.marked) - counters.present - counters.late
    ),
    unknown: counters.unknown,
    expected: expectedStudents.length || counters.marked,
  };

  return (
    <div className="live-monitor fade-in">
      {/* ── Status bar ─────────────────────────────────────────────────── */}
      <div className="camera-status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            className={running ? 'pulse-dot' : 'camera-state-dot'}
            style={{
              background: running
                ? 'var(--accent-success)'
                : 'var(--accent-danger)',
            }}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{sessionLabel}</div>
            <div className="camera-status-endpoint">
              {running ? 'Monitoring' : 'Idle'} ·{' '}
              {engineStatus === 'ready'
                ? `recognition ready${engine.current?.hasEngagementModel ? ' · DAiSEE NN active' : ' · heuristic fallback'}`
                : engineStatus === 'loading'
                ? 'loading the face models…'
                : 'face models unavailable'}
              {rosterSize ? ` · ${rosterSize} registered descriptors` : ''}
            </div>
          </div>
        </div>

        <div className="face-status-chips">
          {/* Animated faces-detected counter */}
          {running && (
            <span
              className={`face-count-badge${
                counters.faces > 0 ? ' face-count-badge-active' : ''
              }`}
            >
              <span className="face-count-num">{counters.faces}</span>
              <span className="face-count-lbl">face{counters.faces !== 1 ? 's' : ''} detected</span>
            </span>
          )}
          <span
            className={`face-status-chip face-status-chip-${
              running ? 'success' : 'info'
            }`}
          >
            {running ? 'Recording' : 'Stopped'}
          </span>
          <span
            className={`face-status-chip face-status-chip-${
              counters.phones > 0 || counters.phoneUsers > 0 ? 'danger' : 'info'
            }`}
          >
            {counters.phones > 0 || counters.phoneUsers > 0
              ? `📱 ${Math.max(counters.phones || 0, counters.phoneUsers || 0)} phone · Not engaged`
              : '💻 Browser camera'}
          </span>
        </div>
      </div>

      {/* ── Live mobile phone / disengagement alert ────────────────────── */}
      {(counters.phones > 0 || counters.phoneUsers > 0) && (
        <div
          className="card camera-message camera-message-error"
          style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
        >
          <div>
            <strong>📱 Mobile phone detected — Not engaged in class</strong>
            <div style={{ fontSize: 12, marginTop: 2, color: 'var(--text-secondary)' }}>
              {phoneAlertStudents.length
                ? `${phoneAlertStudents.join(', ')} marked Not Engaged due to mobile phone usage.`
                : 'A mobile phone is visible in the classroom view.'}
            </div>
          </div>
          <span className="badge badge-danger">NOT ENGAGED</span>
        </div>
      )}

      {/* ── Problems ───────────────────────────────────────────────────── */}
      {(actionError || recognition.error || engineError) && (
        <div className="card camera-message camera-message-error" style={{ marginBottom: 16 }}>
          {actionError ||
            recognition.error ||
            engineError?.message ||
            'The face models could not be loaded.'}
          {engineError && (
            <div style={{ marginTop: 6 }}>
              The models are served from <code>/public/models</code>. Run{' '}
              <code>npm run copy-models</code> after a fresh clone.
            </div>
          )}
        </div>
      )}

      {/* ── Start / stop ───────────────────────────────────────────────── */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="face-form-row" style={{ alignItems: 'flex-end' }}>
          {!session?.id && !running && (
            <label className="face-field">
              <span>Session name (optional)</span>
              <input
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="e.g. CSE-401 · Section A"
                maxLength={120}
              />
            </label>
          )}

          <label className="face-field">
            <span>Match threshold</span>
            <input
              type="number"
              min="0"
              max="1"
              step="0.01"
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
              disabled={running}
            />
          </label>

          <label className="face-field">
            <span>Confirm frames</span>
            <input
              type="number"
              min="1"
              max="30"
              value={confirmFrames}
              onChange={(event) => setConfirmFrames(event.target.value)}
              disabled={running}
            />
          </label>

          <div style={{ display: 'flex', gap: 8 }}>
            {!running && (
              <button
                type="button"
                className="btn btn-success btn-sm"
                onClick={handleStart}
                disabled={busy || !engineReady}
              >
                {busy ? 'Starting…' : '▶ Start monitoring'}
              </button>
            )}
            {running && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleStop}
                disabled={busy}
              >
                {busy ? 'Stopping…' : '⏹ Stop'}
              </button>
            )}
          </div>
        </div>
        <div className="camera-option-note">
          A face is counted only after it matches on {confirmFrames} consecutive
          frames, and a student is written to the attendance once per session.
        </div>
      </div>

      {/* ── Counters ───────────────────────────────────────────────────── */}
      <AttendanceCounters
        counters={counterProps}
        facesDetected={counters.faces}
        averageEngagement={counters.averageEngagement}
      />

      {/* ── Camera + live list ─────────────────────────────────────────── */}
      <div className="live-monitor-layout">
        <div className="live-monitor-left">
          <div className="card camera-panel">
            <div className="camera-panel-header">
              <div>
                <div className="camera-panel-title">Live camera</div>
                <div className="camera-panel-path">
                  YuNet face + SFace recognition + YOLOv8n phone detection run in this browser tab
                </div>
              </div>
              <div className="camera-panel-controls">
                <ToggleSwitch
                  id="live-detections"
                  checked={showDetections}
                  onChange={setShowDetections}
                  label="Face detection"
                />
                <ToggleSwitch
                  id="live-phone"
                  checked={phoneDetection}
                  onChange={setPhoneDetection}
                  label="Phone detection"
                />
                <ToggleSwitch
                  id="live-matrix"
                  checked={showMatrix}
                  onChange={setShowMatrix}
                  label="Face matrix"
                />
              </div>
            </div>

            <CameraFeed
              ref={cameraRef}
              active
              onFrame={onFrame}
              overlay={(size) =>
                showDetections ? (
                  <RecognitionOverlay
                    faces={overlayFaces}
                    phones={phoneDetection ? phones : []}
                    width={size?.width}
                    height={size?.height}
                    showDetails
                  />
                ) : null
              }
            >
              <span className="camera-hint">
                {counters.faces} face{counters.faces === 1 ? '' : 's'} in view ·{' '}
                {counters.matched} recognised
                {counters.phones > 0 ? ` · 📱 ${counters.phones} phone` : ''}
              </span>
            </CameraFeed>
          </div>

          {/* ── Face Matrix ────────────────────────────────────────────── */}
          {showMatrix && (
            <FaceMatrix faces={faces} videoEl={videoEl} />
          )}
        </div>

        <div className="live-monitor-right">
          <div className="card">
            <div className="section-header">
              <div className="section-title">Students in view</div>
              <div className="section-subtitle">
                {faces.length} visible · {counters.unknown} unknown
              </div>
            </div>
            <div className="recognition-list">
              {faces.length === 0 ? (
                <div className="attendance-empty">
                  No faces yet. Start the monitoring and point the camera at the
                  class.
                </div>
              ) : (
                faces.map((face, index) => {
                  const phoneUsing = Boolean(face.engagement?.phone_detected);
                  const notEngaged = face.engagement && !face.engagement.engaged;
                  const accent = phoneUsing
                    ? 'var(--accent-danger)'
                    : face.matched
                    ? 'var(--accent-success)'
                    : face.student_id
                    ? 'var(--accent-warning)'
                    : 'var(--accent-danger)';

                  return (
                    <div
                      className="recognition-item"
                      key={`${face.student_id || 'unk'}-${index}`}
                      style={{
                        borderLeftColor: accent,
                        borderLeftWidth: 3,
                      }}
                    >
                      <div className="recognition-item-name" style={{ justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
                          <span
                            style={{
                              display: 'inline-block',
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: accent,
                              marginRight: 6,
                              flexShrink: 0,
                            }}
                          />
                          {face.matched ? face.full_name || face.student_id : 'Unknown person'}
                        </span>
                        {phoneUsing ? (
                          <span className="badge badge-danger" style={{ fontSize: 10 }}>
                            📱 Phone · Not Engaged
                          </span>
                        ) : notEngaged ? (
                          <span className="badge badge-warning" style={{ fontSize: 10 }}>
                            Not Engaged
                          </span>
                        ) : face.engagement ? (
                          <span className="badge badge-success" style={{ fontSize: 10 }}>
                            Engaged
                          </span>
                        ) : null}
                      </div>
                      <div className="recognition-item-meta">
                        {face.matched
                          ? `${face.external_id || 'no ID'} · sim ${
                              (face.similarity ?? 0).toFixed(3)
                            }`
                          : 'no match in registry'}
                      </div>
                      <div className="recognition-item-meta">
                        {face.engagement?.head_pose || '—'} · gaze{' '}
                        {face.engagement?.gaze_direction || '—'} · ind{' '}
                        {face.engagement?.engagement_score != null
                          ? `${Math.round(face.engagement.engagement_score)}%`
                          : '—'}
                        {phoneUsing ? ' · mobile phone detected' : ''}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Attendance ─────────────────────────────────────────────────── */}
      <AttendanceTable
        rows={attendance}
        expectedStudents={expectedStudents}
        onCorrect={handleCorrect}
        auditTrail={auditTrail}
        showAudit={auditTrail.length > 0}
      />

      {/* ── Report ─────────────────────────────────────────────────────── */}
      {report && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="section-header">
            <div className="section-title">Session report</div>
            <div className="section-subtitle">
              {report.course_name} · {report.session_duration} · saved in Supabase
            </div>
          </div>
          <div className="grid-4">
            <div className="metric-card">
              <div className="metric-value">{report.totals.present}</div>
              <div className="metric-label">Present</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">{report.totals.late}</div>
              <div className="metric-label">Late</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">{report.totals.absent}</div>
              <div className="metric-label">Absent</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">
                {report.average_engagement != null
                  ? Math.round(report.average_engagement)
                  : '—'}
              </div>
              <div className="metric-label">Mean indicator</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
