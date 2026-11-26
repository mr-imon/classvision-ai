import React, { useEffect, useRef } from 'react';

/**
 * Draw the recognition overlay on top of the live preview.
 *
 * Every box shows the recognised identity, the similarity and the observable
 * indicators. Unreliable matches are labelled "Unknown person" and are drawn
 * in amber so a teacher can see immediately that the system is not sure.
 */

const COLORS = {
  confirmed: '#10b981',
  pending: '#f59e0b',
  unknown: '#ef4444',
};

function labelFor(face) {
  if (!face.confirmed) return 'Unknown person';
  return face.full_name || face.student_id || 'Registered student';
}

export default function RecognitionOverlay({
  faces = [],
  width,
  height,
  showDetails = true,
  objectFit = 'fill',
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = width || canvas.width || 0;
    const h = height || canvas.height || 0;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    ctx.clearRect(0, 0, w, h);

    faces.forEach((face) => {
      const [x, y, bw, bh] = face.bbox || [];
      if (bw == null || bh == null) return;

      const color = !face.confirmed
        ? face.student_id
          ? COLORS.pending
          : COLORS.unknown
        : COLORS.confirmed;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, Math.round(h / 320));
      ctx.strokeRect(x, y, bw, bh);

      // Corner accents
      ctx.lineWidth = Math.max(3, Math.round(h / 220));
      const corner = Math.min(bw, bh) * 0.25;
      [
        [x, y, 1, 1],
        [x + bw, y, -1, 1],
        [x, y + bh, 1, -1],
        [x + bw, y + bh, -1, -1],
      ].forEach(([cx, cy, dx, dy]) => {
        ctx.beginPath();
        ctx.moveTo(cx + dx * corner, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + dy * corner);
        ctx.stroke();
      });

      if (!showDetails) {
        ctx.restore();
        return;
      }

      const name = labelFor(face);
      const similarity = face.similarity != null ? face.similarity.toFixed(2) : '—';
      const engagement = face.engagement_score != null ? `${Math.round(face.engagement_score)}%` : '—';
      const lines = [
        `${name}${face.external_id ? ` · ${face.external_id}` : ''}`,
        `sim ${similarity} · ind ${engagement}`,
      ];
      if (face.head_pose || face.gaze_direction) {
        lines.push(`${face.head_pose || '—'} · gaze ${face.gaze_direction || '—'}`);
      }

      const fontSize = Math.max(10, Math.round(h / 34));
      ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
      const lineHeight = fontSize + 4;
      const boxWidth = Math.min(
        w,
        Math.max(...lines.map((line) => ctx.measureText(line).width)) + 16
      );
      const boxHeight = lineHeight * lines.length + 8;
      const boxX = Math.max(0, Math.min(x, w - boxWidth));
      const boxY = y - boxHeight < 0 ? y + bh : y - boxHeight;

      ctx.fillStyle = 'rgba(10, 14, 26, 0.82)';
      ctx.fillRect(boxX, boxY, boxWidth, boxHeight);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(boxX, boxY, boxWidth, boxHeight);

      ctx.fillStyle = color;
      lines.forEach((line, index) => {
        ctx.fillText(line, boxX + 8, boxY + fontSize + 6 + index * lineHeight);
      });

      ctx.restore();
    });
  }, [faces, width, height, showDetails]);

  if (!width || !height) return null;

  return (
    <canvas
      ref={canvasRef}
      className="recognition-overlay"
      style={{ width: '100%', height: '100%', objectFit }}
    />
  );
}
