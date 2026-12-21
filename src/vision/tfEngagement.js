/**
 * Browser-side DAiSEE Temporal Affective Model Runner (TF.js + MediaPipe FaceMesh)
 * =================================================================================
 * Loads the trained MultiScale Temporal Affective CNN (`/model/model.json`) via
 * `window.tf` and extracts 468 3D landmarks via `window.FaceMesh` on padded face
 * crops, projecting landmarks back to full-frame [0, 1] coordinates so scale and
 * framing features match DAiSEE training.
 *
 * Gracefully degrades to `null` when running offline (no CDN scripts) or in Node.
 */

import {
  FRAME_FEAT_DIM,
  SEQUENCE_STEPS,
  buildSequenceTensorData,
  extractFrameFeatures,
} from './landmarkFeatures.js';

const TRACK_TTL_MS = 10000;
const MAX_TRACKS = 32;

function cropFaceToCanvas(image, box, canvas) {
  const [bx, by, bw, bh] = box;
  const padX = bw * 0.4;
  const padY = bh * 0.4;
  const x0 = Math.max(0, Math.floor(bx - padX));
  const y0 = Math.max(0, Math.floor(by - padY));
  const x1 = Math.min(image.width, Math.ceil(bx + bw + padX));
  const y1 = Math.min(image.height, Math.ceil(by + bh + padY));
  const cw = Math.max(1, x1 - x0);
  const ch = Math.max(1, y1 - y0);

  // Use a square-ish minimum crop size (at least 192px) for reliable FaceMesh
  const targetW = Math.max(192, Math.min(320, cw));
  const targetH = Math.max(192, Math.min(320, ch));
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = cw;
  srcCanvas.height = ch;
  const srcCtx = srcCanvas.getContext('2d');
  const imgData = srcCtx.createImageData(cw, ch);
  const dst = imgData.data;
  const src = image.data;

  for (let row = 0; row < ch; row += 1) {
    const srcStart = ((y0 + row) * image.width + x0) * 4;
    const dstStart = row * cw * 4;
    dst.set(src.subarray(srcStart, srcStart + cw * 4), dstStart);
  }
  srcCtx.putImageData(imgData, 0, 0);

  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(srcCanvas, 0, 0, targetW, targetH);

  return { x0, y0, cw, ch };
}

export async function loadTfEngagementModel(modelUrl) {
  if (typeof window === 'undefined' || !window.tf || typeof document === 'undefined') {
    return null;
  }

  let tfModel = null;
  try {
    tfModel = await window.tf.loadGraphModel(modelUrl);
  } catch (err) {
    console.warn('[ClassVision] DAiSEE TF.js model unavailable:', err?.message || err);
    return null;
  }

  let faceMesh = null;
  let pendingResolve = null;
  if (window.FaceMesh) {
    try {
      faceMesh = new window.FaceMesh({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/${file}`,
      });
      faceMesh.setOptions({
        maxNumFaces: 1,
        refineLandmarks: false,
        minDetectionConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
      faceMesh.onResults((results) => {
        if (pendingResolve) {
          const resolve = pendingResolve;
          pendingResolve = null;
          resolve(results?.multiFaceLandmarks?.[0] || null);
        }
      });
      if (typeof faceMesh.initialize === 'function') {
        await faceMesh.initialize();
      }
    } catch (err) {
      console.warn('[ClassVision] MediaPipe FaceMesh init failed:', err?.message || err);
      faceMesh = null;
    }
  }

  if (!faceMesh) {
    return null;
  }

  // Warm up TF.js model once at startup to verify tensor signature & compile shaders.
  try {
    const warmupInput = window.tf.zeros([1, SEQUENCE_STEPS, FRAME_FEAT_DIM]);
    const warmupOut = await tfModel.executeAsync(warmupInput);
    if (Array.isArray(warmupOut)) warmupOut.forEach((t) => t.dispose());
    else warmupOut.dispose();
    warmupInput.dispose();
  } catch (err) {
    console.warn('[ClassVision] DAiSEE TF.js warmup failed:', err?.message || err);
    return null;
  }

  const cropCanvas = document.createElement('canvas');
  const tracks = new Map(); // trackKey -> { cx, cy, frames: [], updatedAt }
  let nextTrackId = 1;
  let faceMeshQueue = Promise.resolve();

  function findOrCreateTrack(box, frame) {
    const cx = (box[0] + box[2] / 2) / Math.max(frame.width, 1);
    const cy = (box[1] + box[3] / 2) / Math.max(frame.height, 1);
    const now = Date.now();

    // Prune stale tracks
    for (const [key, tr] of tracks.entries()) {
      if (now - tr.updatedAt > TRACK_TTL_MS) tracks.delete(key);
    }

    let bestKey = null;
    let bestDist = 0.14;
    for (const [key, tr] of tracks.entries()) {
      const d = Math.hypot(tr.cx - cx, tr.cy - cy);
      if (d < bestDist) {
        bestDist = d;
        bestKey = key;
      }
    }

    if (!bestKey) {
      if (tracks.size >= MAX_TRACKS) {
        const oldestKey = tracks.keys().next().value;
        tracks.delete(oldestKey);
      }
      bestKey = `t_${nextTrackId++}`;
      tracks.set(bestKey, { cx, cy, frames: [], updatedAt: now });
    }

    const track = tracks.get(bestKey);
    track.cx = cx;
    track.cy = cy;
    track.updatedAt = now;
    return track;
  }

  function extractLandmarksForFace(image, box) {
    const run = async () => {
      const crop = cropFaceToCanvas(image, box, cropCanvas);
      const rawLm = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (pendingResolve) {
            pendingResolve = null;
            resolve(null);
          }
        }, 2000);
        pendingResolve = (lm) => {
          clearTimeout(timer);
          resolve(lm);
        };
        faceMesh.send({ image: cropCanvas }).catch(() => {
          clearTimeout(timer);
          if (pendingResolve) {
            pendingResolve = null;
            resolve(null);
          }
        });
      });

      if (!rawLm || rawLm.length < 468) return null;

      // Project crop-normalized coords back into full-frame [0, 1] coords
      const scaleX = crop.cw / Math.max(image.width, 1);
      const scaleY = crop.ch / Math.max(image.height, 1);
      const offX = crop.x0 / Math.max(image.width, 1);
      const offY = crop.y0 / Math.max(image.height, 1);

      return rawLm.slice(0, 468).map((p) => ({
        x: offX + p.x * scaleX,
        y: offY + p.y * scaleY,
        z: (p.z || 0) * scaleX,
      }));
    };

    const next = faceMeshQueue.then(run, run);
    faceMeshQueue = next.catch(() => {});
    return next;
  }

  /**
   * Predict [boredom, engagement, confusion, frustration] in [0, 1] for one face.
   */
  async function predictFace(image, box) {
    const fullLm = await extractLandmarksForFace(image, box);
    if (!fullLm) return null;

    const feat = extractFrameFeatures(fullLm);
    if (!feat) return null;

    const track = findOrCreateTrack(box, image);
    track.frames.push(feat);
    if (track.frames.length > SEQUENCE_STEPS) {
      track.frames.shift();
    }

    const seqData = buildSequenceTensorData(track.frames);
    if (!seqData) return null;

    const tf = window.tf;
    const inputTensor = tf.tensor3d(seqData, [1, SEQUENCE_STEPS, FRAME_FEAT_DIM]);
    try {
      const rawOut = await tfModel.executeAsync(inputTensor);
      const outTensor = Array.isArray(rawOut) ? rawOut[0] : rawOut;
      const vals = Array.from(await outTensor.data());
      if (Array.isArray(rawOut)) rawOut.forEach((t) => t.dispose());
      else outTensor.dispose();

      return {
        boredom: vals[0] ?? 0,
        engagement: vals[1] ?? 0,
        confusion: vals[2] ?? 0,
        frustration: vals[3] ?? 0,
        sequence_frames: track.frames.length,
      };
    } finally {
      inputTensor.dispose();
    }
  }

  return {
    predictFace,
    modelName: 'multiscale_temporal_affective_cnn',
  };
}
