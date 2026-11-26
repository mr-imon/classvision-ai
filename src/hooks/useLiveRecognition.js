import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listRecognitionCandidates } from '../services/faceService';
import {
  listAttendance,
  logRecognitionEvents,
  upsertAttendance,
} from '../services/attendanceService';
import { saveEngagementResultsBatch } from '../services/resultsService';

/**
 * The live recognition loop.
 *
 * Every frame that arrives from the camera is analysed in the browser:
 * faces are detected and matched against stored descriptors **at all times**
 * so the teacher always sees face boxes, names, and counts — even before a
 * session is started.
 *
 * Attendance and engagement *data* are only written to Supabase while a
 * session is active. A confirmed student is written exactly once per
 * session (the database enforces uniqueness).
 */

const LOG_FLUSH_MS = 2000;
const ENGAGEMENT_FLUSH_MS = 6000;

export default function useLiveRecognition({
  engine,
  sessionId,
  threshold = 0.363,
  confirmFrames = 3,
  scheduledStart = null,
  lateThresholdSeconds = 0,
  onError,
}) {
  const [running, setRunning] = useState(false);
  const [faces, setFaces] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [rosterSize, setRosterSize] = useState(0);
  const [error, setError] = useState(null);

  const candidatesRef = useRef([]);
  const confirmationsRef = useRef(new Map());
  const markedRef = useRef(new Set());
  const pendingLogsRef = useRef([]);
  const engagementRef = useRef(new Map());
  const lastLogFlushRef = useRef(0);
  const lastEngagementFlushRef = useRef(0);
  const busyRef = useRef(false);
  const sessionIdRef = useRef(sessionId);
  const candidatesLoadedRef = useRef(false);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  // Load recognition candidates eagerly when the engine is available, so face
  // detection + recognition runs even before a session is started.
  useEffect(() => {
    if (!engine || candidatesLoadedRef.current) return;
    candidatesLoadedRef.current = true;
    (async () => {
      try {
        const { data: candidates } = await listRecognitionCandidates();
        if (candidates?.length) {
          candidatesRef.current = candidates;
          setRosterSize(candidates.length);
        }
      } catch (err) {
        console.warn('[ClassVision] eager candidate load failed:', err);
      }
    })();
  }, [engine]);

  const reportError = useCallback(
    (message) => {
      setError(message);
      if (onError) onError(message);
    },
    [onError]
  );

  /* ------------------------------------------------------------- persistence */

  const flushLogs = useCallback(
    async (force = false) => {
      const pending = pendingLogsRef.current;
      if (!pending.length) return;
      const now = Date.now();
      if (!force && now - lastLogFlushRef.current < LOG_FLUSH_MS) return;
      lastLogFlushRef.current = now;
      pendingLogsRef.current = [];

      const { error: logError } = await logRecognitionEvents(pending);
      if (logError) {
        pendingLogsRef.current = pending.concat(pendingLogsRef.current);
        console.warn('[ClassVision] recognition log write failed:', logError.message);
      }
    },
    []
  );

  const flushEngagement = useCallback(
    async (force = false) => {
      const active = sessionIdRef.current;
      const samples = engagementRef.current;
      if (!active || !samples.size) return;

      const now = Date.now();
      if (!force && now - lastEngagementFlushRef.current < ENGAGEMENT_FLUSH_MS) return;
      lastEngagementFlushRef.current = now;

      const rows = [];
      samples.forEach((face, studentId) => {
        const score = face.engagement?.engagement_score;
        // `engagement_results.engagement_score` is mandatory, so a row
        // without a computed indicator is skipped.
        if (typeof score !== 'number') return;
        rows.push({
          session_id: active,
          student_id: studentId,
          captured_at: new Date().toISOString(),
          engagement_score: score,
          attention_level: face.engagement?.attention_level || null,
          gaze_direction: face.engagement?.gaze_direction || null,
          head_pose: face.engagement?.head_pose || null,
          posture: face.engagement?.posture || null,
          face_visible: face.engagement?.face_visible ?? null,
          drowsy: Boolean(face.engagement?.drowsy),
          confidence: face.similarity ?? null,
          model_key: 'heuristic-v1',
          model_version: '1.0',
          raw_features: face.engagement || {},
        });
      });
      if (!rows.length) return;

      const { error: sampleError } = await saveEngagementResultsBatch(rows);
      if (sampleError) {
        console.warn('[ClassVision] engagement write failed:', sampleError.message);
      }
    },
    []
  );

  /** Write the attendance row of a student that has just been confirmed. */
  const markPresent = useCallback(
    async (face) => {
      const active = sessionIdRef.current;
      if (!active) return;
      if (markedRef.current.has(face.student_id)) return;
      markedRef.current.add(face.student_id);

      const detectedAt = new Date();
      let status = 'present';
      let lateBySeconds = 0;
      if (scheduledStart && lateThresholdSeconds >= 0) {
        const seconds = (detectedAt.getTime() - scheduledStart.getTime()) / 1000;
        if (seconds > lateThresholdSeconds) {
          status = 'late';
          lateBySeconds = Math.round(seconds - lateThresholdSeconds);
        }
      }

      const { data, error: writeError } = await upsertAttendance({
        session_id: active,
        student_id: face.student_id,
        status,
        source: 'auto',
        first_detected_at: detectedAt.toISOString(),
        marked_at: detectedAt.toISOString(),
        late_by_seconds: lateBySeconds,
        similarity: face.similarity,
        detection_count: 1,
        camera_id: 'browser',
      });

      if (writeError) {
        markedRef.current.delete(face.student_id);
        reportError(`Could not save the attendance: ${writeError.message}`);
        return;
      }
      if (data) {
        setAttendance((previous) => {
          const index = previous.findIndex((row) => row.student_id === data.student_id);
          if (index === -1) return [...previous, data];
          const next = [...previous];
          next[index] = data;
          return next;
        });
      }
    },
    [lateThresholdSeconds, reportError, scheduledStart]
  );

  /* ------------------------------------------------------------ frame loop */

  const handleFrame = useCallback(
    async (image) => {
      // Detection always runs — only persistence requires an active session.
      if (!engine || busyRef.current) return;
      busyRef.current = true;

      try {
        const candidates = candidatesRef.current;
        const hasRoster = candidates.length > 0;

        // Detect faces (with embedding when we have a roster to match against).
        const detected = await engine.detect(image, { embed: hasRoster });

        // Match against the roster if available; otherwise mark every face as
        // unmatched so the overlay still draws bounding boxes.
        const matched = hasRoster
          ? engine.match(detected, candidates, threshold)
          : detected.map((face) => ({
              ...face,
              student_id: null,
              full_name: null,
              external_id: null,
              similarity: null,
              matched: false,
            }));

        // Always update the visible faces so the overlay, face matrix, and
        // counters work regardless of session state.
        setFaces(matched);

        // ── Session-only section ──────────────────────────────────────
        // Confirmation counting, attendance marking, and engagement
        // logging only happen while a session is active.
        const active = sessionIdRef.current;
        if (active) {
          // A student counts as present only after matching several frames in
          // a row; a single noisy frame must never create an attendance record.
          matched.forEach((face) => {
            if (!face.matched || !face.student_id) return;
            const count = (confirmationsRef.current.get(face.student_id) || 0) + 1;
            confirmationsRef.current.set(face.student_id, count);
          });
          // Students that are no longer visible lose their confirmation count.
          const visibleIds = new Set(
            matched.filter((face) => face.matched).map((face) => face.student_id)
          );
          confirmationsRef.current.forEach((count, studentId) => {
            if (!visibleIds.has(studentId)) confirmationsRef.current.set(studentId, 0);
          });

          const confirmed = matched.filter(
            (face) =>
              face.matched &&
              (confirmationsRef.current.get(face.student_id) || 0) >= confirmFrames
          );

          confirmed.forEach((face) => {
            engagementRef.current.set(face.student_id, face);
            pendingLogsRef.current.push({
              session_id: active,
              student_id: face.student_id,
              camera_id: 'browser',
              full_name: face.full_name,
              similarity: face.similarity,
              is_unknown: false,
              bbox: face.box,
              engagement_score: face.engagement?.engagement_score ?? null,
              attention_level: face.engagement?.attention_level || null,
              head_pose: face.engagement?.head_pose || null,
              gaze_direction: face.engagement?.gaze_direction || null,
              posture: face.engagement?.posture || null,
              face_visible: face.engagement?.face_visible ?? null,
              drowsy: Boolean(face.engagement?.drowsy),
              indicators: face.engagement || {},
              captured_at: new Date().toISOString(),
            });
          });

          for (const face of confirmed) {
            await markPresent(face);
          }

          flushLogs();
          flushEngagement();
        }
      } catch (frameError) {
        console.warn('[ClassVision] frame failed:', frameError);
      } finally {
        busyRef.current = false;
      }
    },
    [confirmFrames, engine, flushEngagement, flushLogs, markPresent, threshold]
  );

  /* --------------------------------------------------------------- controls */

  const start = useCallback(
    async (activeSessionId) => {
      setError(null);

      // The session id is set synchronously: the caller has just created the
      // session row, and the attendance rows have to be written against it
      // even before the next render.
      const id = activeSessionId || sessionIdRef.current;
      sessionIdRef.current = id;

      const { data: candidates, error: rosterError } = await listRecognitionCandidates();
      if (rosterError) {
        reportError(rosterError.message);
        return false;
      }
      if (!candidates.length) {
        reportError(
          'No registered face descriptors yet. Register the students in Face Registry first.'
        );
        return false;
      }

      candidatesRef.current = candidates;
      setRosterSize(candidates.length);
      confirmationsRef.current = new Map();
      markedRef.current = new Set();
      pendingLogsRef.current = [];
      engagementRef.current = new Map();

      if (id) {
        const { data: stored } = await listAttendance(id);
        if (stored) {
          setAttendance(stored);
          stored.forEach((row) => markedRef.current.add(row.student_id));
        }
      }

      setRunning(true);
      return true;
    },
    [reportError]
  );

  const stop = useCallback(async () => {
    setRunning(false);
    await flushLogs(true);
    await flushEngagement(true);
  }, [flushEngagement, flushLogs]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      flushLogs(true);
      flushEngagement(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [flushEngagement, flushLogs]);

  const counters = useMemo(() => {
    const known = faces.filter((face) => face.matched);
    const scores = known
      .map((face) => face.engagement?.engagement_score)
      .filter((value) => typeof value === 'number');
    const average = scores.length
      ? scores.reduce((sum, value) => sum + value, 0) / scores.length
      : null;

    return {
      faces: faces.length,
      matched: known.length,
      unknown: faces.length - known.length,
      marked: attendance.filter((row) => row.status === 'present' || row.status === 'late')
        .length,
      present: attendance.filter((row) => row.status === 'present').length,
      late: attendance.filter((row) => row.status === 'late').length,
      averageEngagement: average,
    };
  }, [attendance, faces]);

  return {
    running,
    faces,
    attendance,
    counters,
    rosterSize,
    error,
    handleFrame,
    start,
    stop,
    setError,
  };
}
