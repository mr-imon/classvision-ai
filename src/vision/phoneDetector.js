/**
 * Mobile phone & person object detector — YOLOv8n ONNX (COCO 80 classes).
 *
 * Used in the browser via onnxruntime-web to detect mobile phone usage
 * (COCO class 67: "cell phone") and associate detected phones with students
 * (via COCO class 0: "person" bounding-box containment and face proximity).
 *
 * When a student is detected using a mobile phone in class, the engagement
 * pipeline marks that student as not engaged.
 */

import { resizeImage } from './imageOps.js';
import { nonMaximumSuppression } from './detector.js';
import { firstOutput } from './runtime.js';

export const YOLO_INPUT_SIZE = 640;
export const COCO_PERSON_CLASS = 0;
export const COCO_CELL_PHONE_CLASS = 67;

const PAD_VALUE = 114 / 255;

function boxCenter([x, y, w, h]) {
  return [x + w / 2, y + h / 2];
}

function pointInBox(px, py, [bx, by, bw, bh], margin = 0) {
  return (
    px >= bx - margin &&
    px <= bx + bw + margin &&
    py >= by - margin &&
    py <= by + bh + margin
  );
}

function clampBox([x, y, w, h], frameWidth, frameHeight) {
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(frameWidth, x + w);
  const bottom = Math.min(frameHeight, y + h);
  return [left, top, Math.max(0, right - left), Math.max(0, bottom - top)];
}

/**
 * Prepare an RGBA frame for YOLOv8n: resize keeping aspect ratio to fit
 * 640x640, top-left anchor with neutral gray (114) padding, RGB [0..1] CHW.
 */
export function prepareYoloInput(image) {
  const scale = Math.min(YOLO_INPUT_SIZE / image.width, YOLO_INPUT_SIZE / image.height);
  const targetWidth = Math.max(1, Math.round(image.width * scale));
  const targetHeight = Math.max(1, Math.round(image.height * scale));
  const resized = resizeImage(image, targetWidth, targetHeight);

  const plane = YOLO_INPUT_SIZE * YOLO_INPUT_SIZE;
  const tensor = new Float32Array(plane * 3);
  tensor.fill(PAD_VALUE);

  const { data } = resized;
  for (let y = 0; y < targetHeight; y += 1) {
    const srcRow = y * targetWidth;
    const dstRow = y * YOLO_INPUT_SIZE;
    for (let x = 0; x < targetWidth; x += 1) {
      const p = (srcRow + x) * 4;
      const o = dstRow + x;
      tensor[o] = data[p] / 255;
      tensor[plane + o] = data[p + 1] / 255;
      tensor[plane * 2 + o] = data[p + 2] / 255;
    }
  }

  return { tensor, scale };
}

/**
 * Decode YOLOv8n `[1, 84, N]` output tensor for person (0) and cell phone (67).
 */
export function decodeYoloDetections(
  outputData,
  dims,
  {
    scale,
    frameWidth,
    frameHeight,
    phoneThreshold = 0.25,
    personThreshold = 0.45,
    nmsThreshold = 0.45,
    maxDetections = 50,
    minPhoneSize = 12,
  }
) {
  if (!outputData || !dims || dims.length < 3) {
    return { phones: [], persons: [] };
  }

  const numChannels = dims[1];
  const numBoxes = dims[2];
  if (numChannels < 84 || !numBoxes) {
    return { phones: [], persons: [] };
  }

  // Detect whether coordinates are normalized [0, 1] or in [0, 640] pixels.
  let maxCoord = 0;
  for (let i = 0; i < Math.min(64, numBoxes); i += 1) {
    maxCoord = Math.max(
      maxCoord,
      Math.abs(outputData[i]),
      Math.abs(outputData[numBoxes + i]),
      Math.abs(outputData[2 * numBoxes + i]),
      Math.abs(outputData[3 * numBoxes + i])
    );
  }
  const coordMultiplier = maxCoord <= 2.0 ? YOLO_INPUT_SIZE : 1;

  const rawByClass = {
    [COCO_PERSON_CLASS]: { boxes: [], scores: [] },
    [COCO_CELL_PHONE_CLASS]: { boxes: [], scores: [] },
  };

  for (let i = 0; i < numBoxes; i += 1) {
    const personScore = outputData[(4 + COCO_PERSON_CLASS) * numBoxes + i];
    const phoneScore = outputData[(4 + COCO_CELL_PHONE_CLASS) * numBoxes + i];
    if (phoneScore < phoneThreshold && personScore < personThreshold) continue;

    const cx = (outputData[i] * coordMultiplier) / scale;
    const cy = (outputData[numBoxes + i] * coordMultiplier) / scale;
    const bw = (outputData[2 * numBoxes + i] * coordMultiplier) / scale;
    const bh = (outputData[3 * numBoxes + i] * coordMultiplier) / scale;
    if (bw <= 0 || bh <= 0) continue;

    const box = clampBox([cx - bw / 2, cy - bh / 2, bw, bh], frameWidth, frameHeight);

    if (phoneScore >= phoneThreshold && Math.max(box[2], box[3]) >= minPhoneSize) {
      rawByClass[COCO_CELL_PHONE_CLASS].boxes.push(box);
      rawByClass[COCO_CELL_PHONE_CLASS].scores.push(phoneScore);
    }
    if (personScore >= personThreshold) {
      rawByClass[COCO_PERSON_CLASS].boxes.push(box);
      rawByClass[COCO_PERSON_CLASS].scores.push(personScore);
    }
  }

  const keepFor = (classId, label) => {
    const { boxes, scores } = rawByClass[classId];
    if (!boxes.length) return [];
    const kept = nonMaximumSuppression(boxes, scores, nmsThreshold, maxDetections);
    return kept.map((index) => ({
      classId,
      label,
      score: Math.round(scores[index] * 10000) / 10000,
      box: boxes[index],
    }));
  };

  return {
    phones: keepFor(COCO_CELL_PHONE_CLASS, 'cell phone'),
    persons: keepFor(COCO_PERSON_CLASS, 'person'),
  };
}

/**
 * Run YOLOv8n on one RGBA frame to detect mobile phones and people.
 */
export async function detectPhones(ort, session, image, options = {}) {
  if (!session || !image?.width || !image?.height) {
    return { phones: [], persons: [] };
  }

  const { tensor, scale } = prepareYoloInput(image);
  const feeds = {
    [session.inputNames[0]]: new ort.Tensor('float32', tensor, [
      1,
      3,
      YOLO_INPUT_SIZE,
      YOLO_INPUT_SIZE,
    ]),
  };

  const raw = await session.run(feeds);
  const output = firstOutput(session, raw);
  if (!output) return { phones: [], persons: [] };

  return decodeYoloDetections(output.data, output.dims, {
    scale,
    frameWidth: image.width,
    frameHeight: image.height,
    ...options,
  });
}

/**
 * Associate detected mobile phones with detected student faces.
 *
 * Strategy:
 *   1. Link each face to the tightest detected `person` box whose upper area
 *      contains the face centre, then match phones inside that `person` box.
 *   2. Fallback to ergonomic proximity around/below the face (chest/desk/hand
 *      holding zone) when person boxes overlap or are absent.
 *   3. If a single face is in view and a phone is detected in the frame,
 *      associate it with that student unless clearly outside the frame context.
 */
export function associatePhonesWithFaces(faces, { phones = [], persons = [] } = {}) {
  const facePhoneMap = new Map();
  const unmatchedPhones = [];

  if (!phones.length) {
    return { facePhoneMap, unmatchedPhones };
  }

  if (!faces.length) {
    return { facePhoneMap, unmatchedPhones: [...phones] };
  }

  // Match each face index to its enclosing person bounding box (if any).
  const facePersonBox = faces.map((face) => {
    const [fx, fy, fw, fh] = face.box;
    const fcx = fx + fw / 2;
    const fcy = fy + fh / 2;

    let bestPerson = null;
    let bestArea = Infinity;
    for (const person of persons) {
      const [, py, pw, ph] = person.box;
      // Face usually sits in the upper 65% of a seated/standing person box.
      if (!pointInBox(fcx, fcy, person.box, Math.max(fw, fh) * 0.2)) continue;
      if (fcy > py + ph * 0.72) continue;
      const area = pw * ph;
      if (area < bestArea) {
        bestArea = area;
        bestPerson = person;
      }
    }
    return bestPerson;
  });

  phones.forEach((phone) => {
    const [pcx, pcy] = boxCenter(phone.box);
    let matchedIndex = -1;
    let bestDistance = Infinity;

    // 1. Check person-box containment first.
    const personCandidates = [];
    faces.forEach((face, idx) => {
      const person = facePersonBox[idx];
      if (!person) return;
      const margin = Math.max(face.box[2], face.box[3]) * 0.35;
      if (pointInBox(pcx, pcy, person.box, margin)) {
        const [fcx, fcy] = boxCenter(face.box);
        const dist = Math.hypot(pcx - fcx, pcy - fcy);
        personCandidates.push({ idx, dist });
      }
    });

    if (personCandidates.length > 0) {
      personCandidates.sort((a, b) => a.dist - b.dist);
      matchedIndex = personCandidates[0].idx;
    }

    // 2. Ergonomic proximity fallback around/below the student's face.
    if (matchedIndex === -1) {
      faces.forEach((face, idx) => {
        const [fx, fy, fw, fh] = face.box;
        const fcx = fx + fw / 2;
        const fcy = fy + fh / 2;
        const dx = Math.abs(pcx - fcx);
        const dy = pcy - fcy; // positive when phone is below face

        const maxHoriz = Math.max(fw * 2.2, 140);
        const minVert = -fh * 0.9;
        const maxVert = Math.max(fh * 5.5, 320);

        if (dx <= maxHoriz && dy >= minVert && dy <= maxVert) {
          const normDist = Math.hypot(dx / Math.max(fw, 1), dy / Math.max(fh, 1));
          if (normDist < bestDistance) {
            bestDistance = normDist;
            matchedIndex = idx;
          }
        }
      });
    }

    // 3. Single-student webcam fallback: if only one face is in frame, a
    //    visible phone belongs to that student.
    if (matchedIndex === -1 && faces.length === 1) {
      matchedIndex = 0;
    }

    if (matchedIndex === -1) {
      unmatchedPhones.push(phone);
      return;
    }

    const existing = facePhoneMap.get(matchedIndex);
    if (!existing) {
      facePhoneMap.set(matchedIndex, {
        detected: true,
        confidence: phone.score,
        box: phone.box,
        phoneCount: 1,
      });
    } else {
      existing.phoneCount += 1;
      if (phone.score > existing.confidence) {
        existing.confidence = phone.score;
        existing.box = phone.box;
      }
    }
  });

  return { facePhoneMap, unmatchedPhones };
}
