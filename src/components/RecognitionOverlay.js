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
  distracted: '#ef4444',
  phone: '#f43f5e',
};

function labelFor(face) {
  if (!face.confirmed) return 'Unknown person';
  return face.full_name || face.student_id || 'Registered student';
}

export default function RecognitionOverlay({
  faces = [],
  phones = [],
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

    // Draw detected mobile phone boxes first so student labels stay readable on top.
    phones.forEach((phone) => {
      const [px, py, pw, ph] = phone.box || [];
      if (pw == null || ph == null || pw <= 0 || ph <= 0) return;

      ctx.save();
      ctx.strokeStyle = COLORS.phone;
      ctx.lineWidth = Math.max(2, Math.round(h / 280));
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(px, py, pw, ph);
      ctx.setLineDash([]);

      const fontSize = Math.max(10, Math.round(h / 36));
      ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
      const pct = phone.score != null ? ` ${Math.round(phone.score * 100)}%` : '';
      const tag = `📱 Mobile Phone${pct}`;
      const tagWidth = Math.min(w, ctx.measureText(tag).width + 14);
      const tagHeight = fontSize + 10;
      const tagX = Math.max(0, Math.min(px, w - tagWidth));
      const tagY = py - tagHeight < 0 ? py + ph : py - tagHeight;

      ctx.fillStyle = 'rgba(136, 19, 55, 0.9)';
      ctx.fillRect(tagX, tagY, tagWidth, tagHeight);
      ctx.strokeStyle = COLORS.phone;
      ctx.lineWidth = 1;
      ctx.strokeRect(tagX, tagY, tagWidth, tagHeight);
      ctx.fillStyle = '#fff';
      ctx.fillText(tag, tagX + 7, tagY + fontSize + 3);
      ctx.restore();
    });

    faces.forEach((face) => {
      const [x, y, bw, bh] = face.bbox || [];
      if (bw == null || bh == null) return;

      const phoneDetected = Boolean(face.phone_detected);
      const color = phoneDetected
        ? COLORS.distracted
        : !face.confirmed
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
      if (phoneDetected) {
        lines.push('NOT ENGAGED · 📱 Mobile phone');
      } else if (face.head_pose || face.gaze_direction) {
        const statusSuffix = face.engagement_status ? ` · ${face.engagement_status}` : '';
        lines.push(`${face.head_pose || '—'} · gaze ${face.gaze_direction || '—'}${statusSuffix}`);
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
  }, [faces, phones, width, height, showDetails]);

  if (!width || !height) return null;

  return (
    <canvas
      ref={canvasRef}
      className="recognition-overlay"
      style={{ width: '100%', height: '100%', objectFit }}
    />
  );
}
