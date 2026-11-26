/**
 * Face recogniser — the OpenCV Zoo "SFace" ONNX model (2021dec, 128-D).
 *
 * SFace expects an *aligned* 112x112 crop. The alignment is the same
 * similarity transform that OpenCV's `FaceRecognizerSF::alignCrop` uses:
 *
 *   1. the five detected landmarks are matched to the reference template,
 *   2. an Umeyama similarity transform (scale + rotation + translation) is
 *      fitted to those five point pairs,
 *   3. the source frame is warped into the 112x112 template space with
 *      bilinear interpolation.
 *
 * The implementation follows `opencv/modules/objdetect/src/face_recognize.cpp`
 * so the browser produces the same descriptors as the reference code did.
 */

import { toTensor } from './imageOps.js';
import { firstOutput } from './runtime.js';

export const EMBEDDING_DIM = 128;
const ALIGNED_SIZE = 112;

// The five reference points of the SFace template.
const TEMPLATE = [
  [38.2946, 51.6963], // right eye
  [73.5318, 51.5014], // left eye
  [56.0252, 71.7366], // nose tip
  [41.5493, 92.3655], // right mouth corner
  [70.7299, 92.2041], // left mouth corner
];
const TEMPLATE_MEAN = [56.0262, 71.9008];

/**
 * 2x2 SVD.
 *
 * Returns { u, s, v } with A = u * diag(s) * v^T. The second singular value
 * keeps its sign, which the Umeyama transform needs in order to correct a
 * mirrored configuration.
 */
function svd2x2(a00, a01, a10, a11) {
  const e = (a00 + a11) / 2;
  const f = (a00 - a11) / 2;
  const g = (a01 + a10) / 2;
  const h = (a01 - a10) / 2;
  const q = Math.sqrt(e * e + h * h);
  const r = Math.sqrt(f * f + g * g);
  const a1 = Math.atan2(g, f);
  const a2 = Math.atan2(h, e);
  const theta = (a2 + a1) / 2;
  const phi = (a2 - a1) / 2;

  return {
    u: [
      [Math.cos(theta), Math.sin(theta)],
      [-Math.sin(theta), Math.cos(theta)],
    ],
    s: [q + r, q - r],
    v: [
      [Math.cos(phi), -Math.sin(phi)],
      [Math.sin(phi), Math.cos(phi)],
    ],
  };
}

function multiply2x2(a, b) {
  return [
    [a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1]],
    [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1]],
  ];
}

function transpose2x2(a) {
  return [
    [a[0][0], a[1][0]],
    [a[0][1], a[1][1]],
  ];
}

/**
 * Similarity transform that maps the five source landmarks onto the SFace
 * template. Returns the 2x3 matrix [a b c; d e f] (source -> template).
 */
export function similarityTransform(landmarks) {
  const srcMeanX = landmarks.reduce((sum, point) => sum + point[0], 0) / landmarks.length;
  const srcMeanY = landmarks.reduce((sum, point) => sum + point[1], 0) / landmarks.length;

  let a00 = 0;
  let a01 = 0;
  let a10 = 0;
  let a11 = 0;
  for (let i = 0; i < landmarks.length; i += 1) {
    const sx = landmarks[i][0] - srcMeanX;
    const sy = landmarks[i][1] - srcMeanY;
    const dx = TEMPLATE[i][0] - TEMPLATE_MEAN[0];
    const dy = TEMPLATE[i][1] - TEMPLATE_MEAN[1];
    a00 += dx * sx;
    a01 += dx * sy;
    a10 += dy * sx;
    a11 += dy * sy;
  }
  a00 /= landmarks.length;
  a01 /= landmarks.length;
  a10 /= landmarks.length;
  a11 /= landmarks.length;

  const { u, s, v } = svd2x2(a00, a01, a10, a11);
  const sigma = s[1] < 0 ? -1 : 1;

  // T = u * diag(1, sigma) * v^T  — the rotation part of the similarity.
  const t = multiply2x2(
    multiply2x2(u, [
      [1, 0],
      [0, sigma],
    ]),
    transpose2x2(v)
  );

  let varX = 0;
  let varY = 0;
  for (let i = 0; i < landmarks.length; i += 1) {
    const sx = landmarks[i][0] - srcMeanX;
    const sy = landmarks[i][1] - srcMeanY;
    varX += sx * sx;
    varY += sy * sy;
  }
  varX /= landmarks.length;
  varY /= landmarks.length;

  const scale = (s[0] + s[1]) / (varX + varY);

  const matrix = [0, 0, 0, 0, 0, 0];
  matrix[0] = scale * t[0][0];
  matrix[1] = scale * t[0][1];
  matrix[3] = scale * t[1][0];
  matrix[4] = scale * t[1][1];
  matrix[2] = TEMPLATE_MEAN[0] - scale * (t[0][0] * srcMeanX + t[0][1] * srcMeanY);
  matrix[5] = TEMPLATE_MEAN[1] - scale * (t[1][0] * srcMeanX + t[1][1] * srcMeanY);
  return matrix;
}

/**
 * Warp a frame into the 112x112 template space with bilinear interpolation.
 * The destination pixel is mapped back into the source with the inverse
 * transform, exactly like `cv::warpAffine`.
 */
export function alignFace(image, matrix, size = ALIGNED_SIZE) {
  const a = matrix[0];
  const b = matrix[1];
  const c = matrix[2];
  const d = matrix[3];
  const e = matrix[4];
  const f = matrix[5];
  const determinant = a * e - b * d;
  if (!determinant) return null;

  // Inverse of the affine part, applied to the translation as well.
  const ia = e / determinant;
  const ib = -b / determinant;
  const id = -d / determinant;
  const ie = a / determinant;
  const ic = -(ia * c + ib * f);
  const it = -(id * c + ie * f);

  const { width, height, data } = image;
  const out = new Uint8ClampedArray(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const srcX = ia * x + ib * y + ic;
      const srcY = id * x + ie * y + it;

      const x0 = Math.floor(srcX);
      const y0 = Math.floor(srcY);
      const fx = srcX - x0;
      const fy = srcY - y0;

      let r = 0;
      let g = 0;
      let bl = 0;
      for (let dy = 0; dy <= 1; dy += 1) {
        for (let dx = 0; dx <= 1; dx += 1) {
          const xi = x0 + dx;
          const yi = y0 + dy;
          if (xi < 0 || yi < 0 || xi >= width || yi >= height) continue;
          const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
          if (!weight) continue;
          const p = (yi * width + xi) * 4;
          r += data[p] * weight;
          g += data[p + 1] * weight;
          bl += data[p + 2] * weight;
        }
      }

      const o = (y * size + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = bl;
      out[o + 3] = 255;
    }
  }
  return { width: size, height: size, data: out };
}

/**
 * Compute the 128-D descriptor of one detected face.
 *
 * `landmarks` must be in the coordinate system of `image`.
 */
export async function embedFace(ort, session, image, landmarks) {
  const matrix = similarityTransform(landmarks);
  const aligned = alignFace(image, matrix, ALIGNED_SIZE);
  if (!aligned) return null;

  const tensor = toTensor(aligned, true);
  const feeds = {
    [session.inputNames[0]]: new ort.Tensor(
      'float32',
      tensor,
      [1, 3, ALIGNED_SIZE, ALIGNED_SIZE]
    ),
  };
  const raw = await session.run(feeds);
  const output = firstOutput(session, raw);
  const values = output ? output.data : null;
  if (!values || values.length < EMBEDDING_DIM) return null;

  const embedding = new Array(EMBEDDING_DIM);
  for (let i = 0; i < EMBEDDING_DIM; i += 1) embedding[i] = values[i];
  return { embedding, aligned, matrix };
}

/** Cosine similarity between two descriptors. */
export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (!denominator) return -1;
  return dot / denominator;
}
