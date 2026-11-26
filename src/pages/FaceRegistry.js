import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CameraFeed from '../components/CameraFeed';
import useFaceEngine from '../hooks/useFaceEngine';
import { cropToDataUrl } from '../vision/imageOps';
import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  getConsent,
  revokeConsentAndDeleteBiometrics,
  saveConsent,
} from '../services/consentService';
import {
  createFaceEmbedding,
  deleteFaceEmbedding,
  deleteFaceEmbeddingsForStudent,
  listFaceEmbeddings,
} from '../services/faceService';
import {
  createStudent,
  deleteStudent,
  listStudents,
  updateStudent,
} from '../services/studentService';

/**
 * Face Registry.
 *
 * Three steps on one page:
 *
 *   1. pick (or add) the student,
 *   2. record the consent,
 *   3. capture a few samples and save the descriptors.
 *
 * The samples are analysed in the browser: only the 128-D descriptor and a
 * few quality numbers reach Supabase, never the photograph itself.
 */

const MAX_PENDING = 5;

function describeError(error) {
  if (!error) return 'Unknown error.';
  const message = error.message || String(error);
  return error.hint ? `${message} ${error.hint}` : message;
}

export default function FaceRegistry() {
  const { engine, status: engineStatus, error: engineError } = useFaceEngine();
  const cameraRef = useRef(null);

  const [students, setStudents] = useState([]);
  const [embeddings, setEmbeddings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [selectedId, setSelectedId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    full_name: '',
    external_id: '',
    class_section: '',
    seat_label: '',
    email: '',
  });
  const [creating, setCreating] = useState(false);

  const [consent, setConsent] = useState(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [subjectName, setSubjectName] = useState('');
  const [witnessName, setWitnessName] = useState('');

  const [pending, setPending] = useState([]);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [deleting, setDeleting] = useState('');

  const selected = students.find((student) => student.id === selectedId) || null;
  const consentGranted = Boolean(consent?.granted);

  const loadRegistry = useCallback(async () => {
    setLoading(true);
    const [studentResult, embeddingResult] = await Promise.all([
      listStudents(),
      listFaceEmbeddings(),
    ]);
    if (studentResult.error) setLoadError(studentResult.error);
    else setLoadError(null);
    setStudents(studentResult.data || []);
    setEmbeddings(embeddingResult.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadRegistry();
  }, [loadRegistry]);

  const loadConsent = useCallback(async (studentId) => {
    if (!studentId) {
      setConsent(null);
      return;
    }
    const { data } = await getConsent(studentId, CONSENT_VERSION);
    setConsent(data || null);
  }, []);

  useEffect(() => {
    loadConsent(selectedId);
    setPending([]);
    setMessage(null);
    setCaptureError(null);
  }, [selectedId, loadConsent]);

  useEffect(() => {
    setSubjectName(consent?.subject_name || selected?.full_name || '');
  }, [consent, selected]);

  const studentEmbeddings = useMemo(
    () => embeddings.filter((row) => row.student_id === selectedId),
    [embeddings, selectedId]
  );

  /* --------------------------------------------------------------- students */

  const handleCreateStudent = useCallback(
    async (event) => {
      event.preventDefault();
      if (!form.full_name.trim()) return;
      setCreating(true);
      const { data, error } = await createStudent({
        full_name: form.full_name.trim(),
        external_id: form.external_id.trim() || null,
        class_section: form.class_section.trim() || null,
        seat_label: form.seat_label.trim() || null,
        email: form.email.trim() || null,
      });
      setCreating(false);
      if (error) {
        setLoadError(error);
        return;
      }
      setForm({
        full_name: '',
        external_id: '',
        class_section: '',
        seat_label: '',
        email: '',
      });
      setShowForm(false);
      await loadRegistry();
      setSelectedId(data.id);
    },
    [form, loadRegistry]
  );

  const handleDeleteStudent = useCallback(async () => {
    if (!selected) return;
    const count = studentEmbeddings.length;
    if (
      !window.confirm(
        `Delete ${selected.full_name}? This also removes ${count} face descriptor${
          count === 1 ? '' : 's'
        }.`
      )
    ) {
      return;
    }
    const { error } = await deleteStudent(selected.id);
    if (error) {
      setLoadError(error);
      return;
    }
    setSelectedId('');
    await loadRegistry();
  }, [loadRegistry, selected, studentEmbeddings.length]);

  const handleRenameStudent = useCallback(async () => {
    if (!selected) return;
    const name = window.prompt('Full name', selected.full_name);
    if (name == null) return;
    const externalId = window.prompt('Student ID', selected.external_id || '');
    if (externalId == null) return;
    const { error } = await updateStudent(selected.id, {
      full_name: name.trim(),
      external_id: externalId.trim() || null,
    });
    if (error) {
      setLoadError(error);
      return;
    }
    await loadRegistry();
  }, [loadRegistry, selected]);

  /* ---------------------------------------------------------------- consent */

  const handleGrantConsent = useCallback(async () => {
    if (!selectedId || !subjectName.trim()) return;
    setConsentBusy(true);
    const { error } = await saveConsent({
      studentId: selectedId,
      granted: true,
      subjectName: subjectName.trim(),
      witnessName: witnessName.trim(),
    });
    setConsentBusy(false);
    if (error) {
      setCaptureError(error);
      return;
    }
    await loadConsent(selectedId);
  }, [loadConsent, selectedId, subjectName, witnessName]);

  const handleRevokeConsent = useCallback(async () => {
    if (!selectedId) return;
    if (
      !window.confirm(
        `Withdraw the consent of ${selected?.full_name} and delete the stored descriptors?`
      )
    ) {
      return;
    }
    setConsentBusy(true);
    const { error } = await revokeConsentAndDeleteBiometrics(selectedId);
    setConsentBusy(false);
    if (error) {
      setCaptureError(error);
      return;
    }
    await loadConsent(selectedId);
    await loadRegistry();
    setMessage({ success: 'Consent withdrawn and the biometric data deleted.' });
  }, [loadConsent, loadRegistry, selected, selectedId]);

  /* --------------------------------------------------------------- capture */

  const handleCapture = useCallback(async () => {
    if (!selectedId) {
      setCaptureError(new Error('Select a student first.'));
      return;
    }
    if (!consentGranted) {
      setCaptureError(new Error('Record the consent before capturing.'));
      return;
    }
    const frame = cameraRef.current?.captureFrame();
    if (!frame) {
      setCaptureError(new Error('The camera is not ready yet.'));
      return;
    }
    if (!engine.current) {
      setCaptureError(new Error('The face models are still loading.'));
      return;
    }

    setCapturing(true);
    setCaptureError(null);
    setMessage(null);
    try {
      const face = await engine.current.bestFace(frame);
      if (!face) {
        setCaptureError(
          new Error('No face was found in the frame. Face the camera and try again.')
        );
        return;
      }
      setPending((previous) => [
        ...previous,
        {
          id: `${Date.now()}-${previous.length}`,
          embedding: face.embedding,
          quality: face.quality,
          score: face.score,
          blur: face.blur,
          brightness: face.brightness,
          warnings: face.warnings,
          preview: cropToDataUrl(frame, face.box),
        },
      ]);
    } catch (error) {
      setCaptureError(error);
    } finally {
      setCapturing(false);
    }
  }, [consentGranted, engine, selectedId]);

  const handleSave = useCallback(async () => {
    if (!selectedId || !pending.length) return;
    setSaving(true);
    setMessage(null);
    let saved = 0;
    let failure = null;

    for (const item of pending) {
      const { error } = await createFaceEmbedding({
        studentId: selectedId,
        embedding: item.embedding,
        quality: item.quality,
        detectionScore: item.score,
        blur: item.blur,
        brightness: item.brightness,
        metadata: { warnings: item.warnings },
      });
      if (error) {
        failure = error;
        break;
      }
      saved += 1;
      setPending((previous) => previous.filter((row) => row.id !== item.id));
    }

    await loadRegistry();
    setSaving(false);
    if (failure) {
      setMessage({ error: `Saved ${saved} of ${pending.length}. ${describeError(failure)}` });
    } else {
      setMessage({
        success: `Saved ${saved} descriptor${saved === 1 ? '' : 's'} for ${
          selected?.full_name || 'the student'
        }.`,
      });
    }
  }, [loadRegistry, pending, selected, selectedId]);

  const handleDeleteEmbedding = useCallback(
    async (embeddingId) => {
      if (!window.confirm('Delete this descriptor?')) return;
      setDeleting(embeddingId);
      const { error } = await deleteFaceEmbedding(embeddingId);
      if (error) setLoadError(error);
      await loadRegistry();
      setDeleting('');
    },
    [loadRegistry]
  );

  const handleDeleteAll = useCallback(async () => {
    if (!selectedId) return;
    if (
      !window.confirm(
        `Delete all ${studentEmbeddings.length} descriptors of ${selected?.full_name}?`
      )
    ) {
      return;
    }
    setDeleting('all');
    const { error } = await deleteFaceEmbeddingsForStudent(selectedId);
    if (error) setLoadError(error);
    await loadRegistry();
    setDeleting('');
  }, [loadRegistry, selected, selectedId, studentEmbeddings.length]);

  /* ---------------------------------------------------------------- render */

  const engineReady = engineStatus === 'ready';

  return (
    <div className="face-registry fade-in">
      {/* ── Status bar ─────────────────────────────────────────────────── */}
      <div className="camera-status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            className={engineReady ? 'pulse-dot' : 'camera-state-dot'}
            style={{
              background: engineReady
                ? 'var(--accent-success)'
                : 'var(--accent-danger)',
            }}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              Face Registry · {loading ? 'loading…' : `${students.length} students`}
            </div>
            <div className="camera-status-endpoint">
              {embeddings.length} descriptors stored in Supabase
            </div>
          </div>
        </div>

        <div className="face-status-chips">
          <span
            className={`face-status-chip face-status-chip-${
              engineReady ? 'success' : 'warning'
            }`}
          >
            {engineReady ? 'YuNet + SFace ready' : 'Loading the face models…'}
          </span>
        </div>
      </div>

      {(loadError || engineError) && (
        <div className="card camera-message camera-message-error" style={{ marginBottom: 16 }}>
          {describeError(loadError || engineError)}
          {engineError && (
            <div style={{ marginTop: 6 }}>
              The models are served from <code>/public/models</code>. Run{' '}
              <code>npm run copy-models</code> after a fresh clone.
            </div>
          )}
        </div>
      )}

      <div className="face-layout">
        {/* ── Left: students ───────────────────────────────────────────── */}
        <div className="face-column">
          <div className="card face-card">
            <div className="face-card-header">
              <div>
                <div className="face-section-title">👤 Students</div>
                <div className="face-section-sub">
                  The people whose faces may be recognised in your classes.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowForm((value) => !value)}
              >
                {showForm ? 'Cancel' : '+ New student'}
              </button>
            </div>

            {showForm && (
              <form className="face-create-form" onSubmit={handleCreateStudent}>
                <label className="face-field">
                  <span>Full name *</span>
                  <input
                    value={form.full_name}
                    onChange={(event) =>
                      setForm((previous) => ({ ...previous, full_name: event.target.value }))
                    }
                    placeholder="e.g. Aisha Rahman"
                    maxLength={120}
                    required
                  />
                </label>
                <div className="face-form-row">
                  <label className="face-field">
                    <span>Student ID</span>
                    <input
                      value={form.external_id}
                      onChange={(event) =>
                        setForm((previous) => ({
                          ...previous,
                          external_id: event.target.value,
                        }))
                      }
                      placeholder="e.g. 2021-12345"
                      maxLength={80}
                    />
                  </label>
                  <label className="face-field">
                    <span>Class / section</span>
                    <input
                      value={form.class_section}
                      onChange={(event) =>
                        setForm((previous) => ({
                          ...previous,
                          class_section: event.target.value,
                        }))
                      }
                      placeholder="e.g. A"
                      maxLength={60}
                    />
                  </label>
                </div>
                <div className="face-form-row">
                  <label className="face-field">
                    <span>Seat label</span>
                    <input
                      value={form.seat_label}
                      onChange={(event) =>
                        setForm((previous) => ({
                          ...previous,
                          seat_label: event.target.value,
                        }))
                      }
                      placeholder="e.g. R2-C3"
                      maxLength={40}
                    />
                  </label>
                  <label className="face-field">
                    <span>Email (optional)</span>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, email: event.target.value }))
                      }
                      placeholder="student@example.edu"
                      maxLength={160}
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={creating || !form.full_name.trim()}
                >
                  {creating ? 'Creating…' : 'Create student'}
                </button>
              </form>
            )}

            <label className="face-field" style={{ marginTop: 14 }}>
              <span>Selected student</span>
              <select
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                disabled={loading}
              >
                <option value="">
                  {loading ? 'Loading students…' : 'Choose a student…'}
                </option>
                {students.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.full_name}
                    {student.external_id ? ` · ${student.external_id}` : ''}
                  </option>
                ))}
              </select>
            </label>

            {students.length === 0 && !loading && (
              <div className="face-empty">
                No students yet. Create the first one above.
              </div>
            )}

            {selected && (
              <div className="face-selected-summary">
                <div>
                  <div className="face-selected-name">{selected.full_name}</div>
                  <div className="face-section-sub">
                    {selected.external_id || 'No student ID'} ·{' '}
                    {selected.class_section || 'No section'} ·{' '}
                    {selected.seat_label || 'No seat'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleRenameStudent}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleDeleteStudent}
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Consent */}
          <div className="card face-card">
            <div className="face-card-header">
              <div>
                <div className="face-section-title">📋 Consent</div>
                <div className="face-section-sub">
                  A face descriptor may only be stored with an informed and
                  revocable consent.
                </div>
              </div>
            </div>

            {!selected && (
              <div className="camera-message camera-message-info">
                Select a student first.
              </div>
            )}

            {selected && consentGranted && (
              <>
                <div className="camera-message camera-message-info">
                  {consent.subject_name || selected.full_name} consented on{' '}
                  {new Date(consent.granted_at).toLocaleDateString()}.
                </div>
                <div className="face-actions">
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleRevokeConsent}
                    disabled={consentBusy}
                  >
                    Withdraw &amp; delete data
                  </button>
                </div>
              </>
            )}

            {selected && !consentGranted && (
              <>
                <div className="face-consent-text">
                  <div className="face-consent-title">
                    {CONSENT_TEXT[CONSENT_VERSION].title}
                  </div>
                  {CONSENT_TEXT[CONSENT_VERSION].body.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>
                <div className="face-form-row" style={{ marginTop: 12 }}>
                  <label className="face-field">
                    <span>Name of the data subject</span>
                    <input
                      value={subjectName}
                      onChange={(event) => setSubjectName(event.target.value)}
                      maxLength={160}
                    />
                  </label>
                  <label className="face-field">
                    <span>Teacher / witness</span>
                    <input
                      value={witnessName}
                      onChange={(event) => setWitnessName(event.target.value)}
                      placeholder="Your name"
                      maxLength={160}
                    />
                  </label>
                </div>
                <div className="face-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleGrantConsent}
                    disabled={consentBusy || !subjectName.trim()}
                  >
                    {consentBusy ? 'Saving…' : 'I confirm the consent — record it'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* ── Right: capture ───────────────────────────────────────────── */}
        <div className="face-column">
          <div className="card face-card">
            <div className="face-card-header">
              <div>
                <div className="face-section-title">📸 Capture samples</div>
                <div className="face-section-sub">
                  {selected
                    ? `Capture 3–5 samples of ${selected.full_name}.`
                    : 'Select a student to start.'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleCapture}
                disabled={
                  !selected ||
                  !consentGranted ||
                  !engineReady ||
                  capturing ||
                  pending.length >= MAX_PENDING
                }
              >
                {capturing ? 'Analysing…' : 'Capture sample'}
              </button>
            </div>

            {!selected && (
              <div className="camera-message camera-message-info">
                Choose the student the samples belong to.
              </div>
            )}
            {selected && !consentGranted && (
              <div className="camera-message camera-message-error">
                Record the consent before capturing.
              </div>
            )}

            {captureError && (
              <div className="camera-message camera-message-error">
                {describeError(captureError)}
              </div>
            )}
            {message && (
              <div
                className={`camera-message ${
                  message.error ? 'camera-message-error' : 'camera-message-info'
                }`}
              >
                {message.error || message.success}
              </div>
            )}

            <CameraFeed ref={cameraRef} active initialResolution="640x480" />

            <div className="face-pending-grid">
              {pending.map((item, index) => (
                <div className="face-pending-item" key={item.id}>
                  {item.preview ? (
                    <img
                      className="face-pending-thumb"
                      src={item.preview}
                      alt={`Capture ${index + 1}`}
                    />
                  ) : (
                    <div className="face-pending-thumb face-pending-placeholder">🙂</div>
                  )}
                  <div className="face-pending-meta">
                    <span className="badge badge-success" style={{ fontSize: 9 }}>
                      Q {Math.round(item.quality || 0)}
                    </span>
                    <button
                      type="button"
                      className="face-icon-button"
                      onClick={() =>
                        setPending((previous) =>
                          previous.filter((row) => row.id !== item.id)
                        )
                      }
                      title="Discard this capture"
                      aria-label="Discard this capture"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
              {pending.length === 0 && (
                <div className="face-empty face-pending-empty">
                  No captures yet. Three to five samples give the best result.
                </div>
              )}
            </div>

            <div className="face-actions">
              <button
                type="button"
                className="btn btn-success btn-sm"
                onClick={handleSave}
                disabled={!selected || !pending.length || saving}
              >
                {saving
                  ? 'Saving…'
                  : `Save ${pending.length || ''} descriptor${
                      pending.length === 1 ? '' : 's'
                    }`}
              </button>
              <span className="face-hint">
                Only the 128-D descriptor is stored — never the photograph.
              </span>
            </div>
          </div>

          {/* Stored descriptors */}
          <div className="card face-card">
            <div className="face-card-header">
              <div>
                <div className="face-section-title">🗂️ Stored descriptors</div>
                <div className="face-section-sub">
                  {selected
                    ? `${studentEmbeddings.length} descriptor${
                        studentEmbeddings.length === 1 ? '' : 's'
                      } for ${selected.full_name}`
                    : 'Select a student to see their descriptors.'}
                </div>
              </div>
              {selected && studentEmbeddings.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleDeleteAll}
                  disabled={Boolean(deleting)}
                >
                  Delete all
                </button>
              )}
            </div>

            <div className="face-embedding-list">
              {selected && studentEmbeddings.length === 0 && (
                <div className="face-empty">
                  No descriptors yet. Capture a few samples above.
                </div>
              )}
              {studentEmbeddings.map((row) => (
                <div className="face-embedding-item" key={row.id}>
                  <div>
                    <div className="face-embedding-title">
                      Sample · {row.embedding_dim || 128}-D
                    </div>
                    <div className="face-embedding-meta">
                      Quality {row.quality != null ? Math.round(row.quality) : '—'} ·{' '}
                      {row.recognizer_name || 'SFace'} ·{' '}
                      {new Date(row.created_at).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => handleDeleteEmbedding(row.id)}
                    disabled={deleting === row.id}
                  >
                    {deleting === row.id ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
