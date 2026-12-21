/**
 * Shared Landmark Feature Engineering (Browser-side mirror of `train/features.py`)
 * ===============================================================================
 * Converts 468 MediaPipe FaceMesh landmarks [{x, y, z}, ...] into:
 *   - 1404 translation- and scale-invariant 3D landmarks (nose-centered, IOD-scaled)
 *   -   24 affective/pose/eye/mouth/brow/framing geometric descriptors
 *   -   24 temporal frame-to-frame deltas across a T=6 sliding window
 * Total per-frame dimension: 1452 float32 values.
 */

export const N_LANDMARKS = 468;
export const GEOM_DIM = 24;
export const FRAME_FEAT_DIM = N_LANDMARKS * 3 + GEOM_DIM + GEOM_DIM; // 1452
export const SEQUENCE_STEPS = 6;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
}

function dist2(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Extract (1428 static, 24 geom) from a single frame's 468 landmarks.
 * @param {Array<{x:number, y:number, z?:number}>} lm
 */
export function extractFrameFeatures(lm) {
  if (!lm || lm.length < N_LANDMARKS) return null;

  const anchor = lm[1]; // nose tip
  const iod = Math.max(dist3(lm[263], lm[33]), 1e-4);

  const staticVec = new Float32Array(N_LANDMARKS * 3 + GEOM_DIM);
  for (let i = 0; i < N_LANDMARKS; i += 1) {
    const p = lm[i];
    const base = i * 3;
    staticVec[base] = clamp((p.x - anchor.x) / iod, -5, 5);
    staticVec[base + 1] = clamp((p.y - anchor.y) / iod, -5, 5);
    staticVec[base + 2] = clamp(((p.z || 0) - (anchor.z || 0)) / iod, -5, 5);
  }

  const eyeMidX = 0.5 * (lm[33].x + lm[263].x);
  const eyeMidY = 0.5 * (lm[33].y + lm[263].y);
  const yawProxy = (lm[1].x - eyeMidX) / iod;
  const pitchProxy = (lm[1].y - eyeMidY) / iod;

  const eyeDx = lm[263].x - lm[33].x;
  const eyeDy = lm[263].y - lm[33].y;
  const eyeLen2 = Math.max(Math.hypot(eyeDx, eyeDy), 1e-4);
  const rollSin = eyeDy / eyeLen2;
  const rollCos = eyeDx / eyeLen2;

  const zYawDiff = ((lm[263].z || 0) - (lm[33].z || 0)) / iod;
  const zPitchDiff = ((lm[152].z || 0) - (lm[10].z || 0)) / iod;

  const earR = dist3(lm[159], lm[145]) / Math.max(dist3(lm[33], lm[133]), 1e-4);
  const earL = dist3(lm[386], lm[374]) / Math.max(dist3(lm[263], lm[362]), 1e-4);
  const earMean = 0.5 * (earR + earL);
  const earAsym = Math.abs(earL - earR);

  const mouthW = dist3(lm[291], lm[61]);
  const mar = dist3(lm[13], lm[14]) / Math.max(mouthW, 1e-4);
  const mouthWidthNorm = mouthW / iod;
  const mouthCenterY = 0.5 * (lm[13].y + lm[14].y);
  const cornersY = 0.5 * (lm[61].y + lm[291].y);
  const smileProxy = (mouthCenterY - cornersY) / iod;

  const browHR = dist3(lm[52], lm[159]) / iod;
  const browHL = dist3(lm[282], lm[386]) / iod;
  const browFurrow = dist3(lm[285], lm[55]) / iod;
  const browTiltR = (lm[55].y - lm[52].y) / iod;
  const browTiltL = (lm[285].y - lm[282].y) / iod;

  const faceW = dist2(lm[454], lm[234]);
  const faceH = dist2(lm[152], lm[10]);
  const centerX = lm[1].x - 0.5;
  const centerY = lm[1].y - 0.5;
  const cheekR = dist2(lm[1], lm[234]);
  const cheekL = dist2(lm[454], lm[1]);
  const aspectYaw = (cheekR - cheekL) / Math.max(faceW, 1e-4);

  const rawGeom = [
    yawProxy,
    pitchProxy,
    rollSin,
    rollCos,
    zYawDiff,
    zPitchDiff,
    earR,
    earL,
    earMean,
    earAsym,
    mar,
    mouthWidthNorm,
    smileProxy,
    browHR,
    browHL,
    browFurrow,
    browTiltR,
    browTiltL,
    faceW,
    faceH,
    centerX,
    centerY,
    aspectYaw,
    iod,
  ];

  const geom = new Float32Array(GEOM_DIM);
  const geomOffset = N_LANDMARKS * 3;
  for (let i = 0; i < GEOM_DIM; i += 1) {
    const val = clamp(rawGeom[i], -10, 10);
    geom[i] = val;
    staticVec[geomOffset + i] = val;
  }

  return { staticVec, geom };
}

/**
 * Build flat Float32Array of shape [1, SEQUENCE_STEPS, FRAME_FEAT_DIM] from
 * a chronological array of `{ staticVec, geom }` frame entries.
 * Pads earlier slots with the oldest frame if fewer than SEQUENCE_STEPS exist.
 */
export function buildSequenceTensorData(frames) {
  if (!frames || !frames.length) return null;
  const padded = [];
  const missing = SEQUENCE_STEPS - frames.length;
  for (let i = 0; i < missing; i += 1) padded.push(frames[0]);
  const slice = frames.slice(-SEQUENCE_STEPS);
  for (let i = 0; i < slice.length; i += 1) padded.push(slice[i]);

  const out = new Float32Array(SEQUENCE_STEPS * FRAME_FEAT_DIM);
  const staticDim = N_LANDMARKS * 3 + GEOM_DIM; // 1428

  for (let t = 0; t < SEQUENCE_STEPS; t += 1) {
    const rowOffset = t * FRAME_FEAT_DIM;
    out.set(padded[t].staticVec, rowOffset);
    const deltaOffset = rowOffset + staticDim;
    if (t > 0) {
      const cur = padded[t].geom;
      const prev = padded[t - 1].geom;
      for (let g = 0; g < GEOM_DIM; g += 1) {
        out[deltaOffset + g] = clamp(cur[g] - prev[g], -5, 5);
      }
    }
  }
  return out;
}
