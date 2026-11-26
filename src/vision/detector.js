/**
 * Face detector — the OpenCV Zoo "YuNet" ONNX model (2023mar).
 *
 * The published model is a YOLOv8-style detector with a fixed 640x640 input
 * and twelve outputs (class, objectness, box and five landmarks for three
 * strides). The decoding below follows OpenCV 5.0's `FaceDetectorYN`
 * implementation exactly, so the browser finds the same faces as the
 * reference implementation did:
 *
 *   score      = sqrt(clamp(cls) * clamp(obj))
 *   box centre = (cell + offset) * stride,  size = exp(offset) * stride
 *   landmarks  = (landmark offset + cell) * stride
 *
 * The frame is scaled down so it fits into 640x640 and padded with black on
 * the right/bottom, which is what OpenCV does when it pads an image to a
 * multiple of the network stride.
 */

import { padImage, resizeImage, toTensor } from './imageOps.js';
import { collectOutputs } from './runtime.js';

export const DETECTOR_INPUT_SIZE = 640;
const STRIDES = [8, 16, 32];

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Greedy non-maximum suppression, equivalent to `cv::dnn::NMSBoxes`:
 * boxes are visited in descending score order and a box is dropped when it
 * overlaps an already kept box by more than `nmsThreshold` (IoU).
 */
export function nonMaximumSuppression(boxes, scores, nmsThreshold, topK) {
  const order = scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score);

  const kept = [];
  const suppressed = new Array(boxes.length).fill(false);

  for (const candidate of order) {
    if (suppressed[candidate.index]) continue;
    kept.push(candidate.index);
    if (kept.length >= topK) break;

    const [ax, ay, aw, ah] = boxes[candidate.index];
    const areaA = aw * ah;
    for (const other of order) {
      if (other.index === candidate.index || suppressed[other.index]) continue;
      const [bx, by, bw, bh] = boxes[other.index];
      const interWidth = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
      const interHeight = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
      const intersection = interWidth * interHeight;
      const union = areaA + bw * bh - intersection;
      const iou = union > 0 ? intersection / union : 0;
      if (iou > nmsThreshold) suppressed[other.index] = true;
    }
  }
  return kept;
}

/**
 * Decode the raw network outputs into faces.
 *
 * `outputs` maps an output name to its flat float data:
 *   cls_8/16/32, obj_8/16/32, bbox_8/16/32, kps_8/16/32
 */
export function decodeDetections(outputs, { scoreThreshold, nmsThreshold, topK, scale }) {
  const faces = [];
  const boxes = [];
  const scores = [];

  STRIDES.forEach((stride) => {
    const cols = DETECTOR_INPUT_SIZE / stride;
    const rows = DETECTOR_INPUT_SIZE / stride;
    const cls = outputs[`cls_${stride}`];
    const obj = outputs[`obj_${stride}`];
    const bbox = outputs[`bbox_${stride}`];
    const kps = outputs[`kps_${stride}`];
    if (!cls || !obj || !bbox || !kps) return;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const index = r * cols + c;
        const score = Math.sqrt(clamp01(cls[index]) * clamp01(obj[index]));
        if (score < scoreThreshold) continue;

        const cx = (c + bbox[index * 4]) * stride;
        const cy = (r + bbox[index * 4 + 1]) * stride;
        const w = Math.exp(bbox[index * 4 + 2]) * stride;
        const h = Math.exp(bbox[index * 4 + 3]) * stride;

        const landmarks = [];
        for (let n = 0; n < 5; n += 1) {
          landmarks.push([
            (kps[index * 10 + n * 2] + c) * stride,
            (kps[index * 10 + n * 2 + 1] + r) * stride,
          ]);
        }

        // Back to the coordinate system of the original frame.
        const box = [cx - w / 2, cy - h / 2, w, h].map((value) => value / scale);
        const scaledLandmarks = landmarks.map(([x, y]) => [x / scale, y / scale]);

        boxes.push(box);
        scores.push(score);
        faces.push({ score, box, landmarks: scaledLandmarks });
      }
    }
  });

  const kept = nonMaximumSuppression(boxes, scores, nmsThreshold, topK);
  return kept.map((index) => faces[index]);
}

/**
 * Prepare a frame for the detector: scale it into the 640x640 square and pad
 * the remainder with black. Returns the tensor data and the scale factor that
 * was applied, so detections can be mapped back to the original frame.
 */
export function prepareDetectorInput(image) {
  const scale = Math.min(
    DETECTOR_INPUT_SIZE / image.width,
    DETECTOR_INPUT_SIZE / image.height
  );
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const resized = resizeImage(image, width, height);
  const padded = padImage(resized, DETECTOR_INPUT_SIZE, DETECTOR_INPUT_SIZE);
  return { tensor: toTensor(padded, true), scale };
}

/**
 * Run the detector on one frame.
 *
 * `ort` is the onnxruntime module (onnxruntime-web in the browser) and is
 * passed in so this file stays runtime agnostic.
 */
export async function detectFaces(ort, session, image, options = {}) {
  const {
    scoreThreshold = 0.5,
    nmsThreshold = 0.3,
    topK = 5000,
  } = options;

  const { tensor, scale } = prepareDetectorInput(image);
  const feeds = {
    [session.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 3, 640, 640]),
  };
  const raw = await session.run(feeds);
  const outputs = collectOutputs(session, raw);

  return decodeDetections(outputs, { scoreThreshold, nmsThreshold, topK, scale });
}
