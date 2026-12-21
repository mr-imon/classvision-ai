import React, { useEffect, useRef } from 'react';

/**
 * Face Matrix — a visual surveillance-style grid of detected faces.
 *
 * Each cell shows:
 *   - A live cropped thumbnail from the camera video element
 *   - Identity label (name, student ID, or "Unknown")
 *   - Similarity score badge
 *   - Engagement indicator
 *   - Color-coded border: green (confirmed), amber (pending), red (unknown)
 *
 * Props:
 *   faces     — the matched face array from useLiveRecognition
 *   videoEl   — the HTMLVideoElement from CameraFeed (used for thumbnail capture)
 */

const BORDER_COLOR = {
  confirmed: '#10b981',
  pending: '#f59e0b',
  unknown: '#ef4444',
  distracted: '#ef4444',
};

const THUMB_SIZE = 80; // px — the off-screen canvas capture size

function getFaceColor(face) {
  if (face.engagement?.phone_detected) return BORDER_COLOR.distracted;
  if (face.matched) return BORDER_COLOR.confirmed;
  if (face.student_id) return BORDER_COLOR.pending;
  return BORDER_COLOR.unknown;
}

function FaceThumbnail({ face, videoEl }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !videoEl || !videoEl.videoWidth) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const [bx, by, bw, bh] = face.bbox || face.box || [];
    if (bw == null || bh == null || bw <= 0 || bh <= 0) {
      ctx.clearRect(0, 0, THUMB_SIZE, THUMB_SIZE);
      return;
    }

    // Add a small padding around the face
    const pad = Math.round(Math.min(bw, bh) * 0.15);
    const sx = Math.max(0, bx - pad);
    const sy = Math.max(0, by - pad);
    const sw = Math.min(videoEl.videoWidth - sx, bw + pad * 2);
    const sh = Math.min(videoEl.videoHeight - sy, bh + pad * 2);

    canvas.width = THUMB_SIZE;
    canvas.height = THUMB_SIZE;

    ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, THUMB_SIZE, THUMB_SIZE);
  });

  return (
    <canvas
      ref={canvasRef}
      className="face-matrix-thumb"
      width={THUMB_SIZE}
      height={THUMB_SIZE}
    />
  );
}

export default function FaceMatrix({ faces = [], videoEl = null }) {
  if (faces.length === 0) return null;

  return (
    <div className="card face-matrix-card">
      <div className="section-header" style={{ marginBottom: 12 }}>
        <div>
          <div className="section-title">🎯 Face Matrix</div>
          <div className="section-subtitle">
            {faces.length} face{faces.length !== 1 ? 's' : ''} detected in frame
          </div>
        </div>
        <div className="face-detected-badge">
          <span className="face-detected-count">{faces.length}</span>
          <span className="face-detected-label">IN VIEW</span>
        </div>
      </div>

      <div className="face-matrix-grid">
        {faces.map((face, index) => {
          const color = getFaceColor(face);
          const name = face.matched
            ? face.full_name || face.student_id || 'Registered'
            : 'Unknown';
          const externalId = face.external_id || null;
          const similarity =
            face.similarity != null ? (face.similarity * 100).toFixed(0) : null;
          const engagement =
            face.engagement?.engagement_score != null
              ? Math.round(face.engagement.engagement_score)
              : null;
          const headPose = face.engagement?.head_pose || null;
          const gaze = face.engagement?.gaze_direction || null;
          const phoneDetected = Boolean(face.engagement?.phone_detected);
          const notEngaged = face.engagement && !face.engagement.engaged;

          return (
            <div
              className="face-matrix-cell"
              key={`${face.student_id || 'unk'}-${index}`}
              style={{ '--cell-color': color }}
            >
              {/* Thumbnail */}
              <div className="face-matrix-thumb-wrap">
                {videoEl ? (
                  <FaceThumbnail face={face} videoEl={videoEl} />
                ) : (
                  <div className="face-matrix-thumb-placeholder">
                    <span>👤</span>
                  </div>
                )}
                {/* Engagement pill overlaid on thumb */}
                {engagement != null && (
                  <div
                    className="face-matrix-engagement-pill"
                    style={{
                      background:
                        engagement >= 72
                          ? 'rgba(16,185,129,0.9)'
                          : engagement >= 45
                          ? 'rgba(245,158,11,0.9)'
                          : 'rgba(239,68,68,0.9)',
                    }}
                  >
                    {engagement}%
                  </div>
                )}
              </div>

              {/* Info */}
              <div className="face-matrix-info">
                <div className="face-matrix-name" title={name}>
                  {name}
                </div>
                {externalId && (
                  <div className="face-matrix-id">{externalId}</div>
                )}
                <div className="face-matrix-badges">
                  {phoneDetected && (
                    <span
                      className="face-matrix-badge"
                      style={{ color: '#ef4444', borderColor: '#ef4444' }}
                    >
                      📱 Mobile · Not Engaged
                    </span>
                  )}
                  {!phoneDetected && notEngaged && (
                    <span
                      className="face-matrix-badge"
                      style={{ color: '#ef4444', borderColor: '#ef4444' }}
                    >
                      Not Engaged
                    </span>
                  )}
                  {similarity != null && (
                    <span
                      className="face-matrix-badge"
                      style={{ color, borderColor: color }}
                    >
                      {similarity}% sim
                    </span>
                  )}
                  {headPose && (
                    <span className="face-matrix-badge face-matrix-badge-muted">
                      {headPose}
                    </span>
                  )}
                  {gaze && (
                    <span className="face-matrix-badge face-matrix-badge-muted">
                      👁 {gaze}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
