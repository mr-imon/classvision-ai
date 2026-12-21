/**
 * Observable engagement indicators.
 *
 * The numbers produced here are *measurements*, not psychological states:
 * head orientation from the five landmarks, a gaze proxy from the brightness
 * centroid of the eye band, eye openness from the vertical spread of the dark
 * pixels, and framing quality from the detection box. The final score is a
 * transparent weighted sum of those four indicators, so a reader can redo the
 * arithmetic by hand.
 *
 * This is a direct port of the reference implementation the project used
 * before the pipeline moved into the browser, so the stored engagement rows
 * stay comparable.
 */

import { laplacianVariance, meanBrightness, toGrayscale } from './imageOps.js';

export const DEFAULT_WEIGHTS = {
  pose: 0.35,
  gaze: 0.3,
  visibility: 0.2,
  alertness: 0.15,
};

export const HIGH_THRESHOLD = 0.72;
export const LOW_THRESHOLD = 0.45;

const ALIGNED_SIZE = 112;
const EYE_BAND_TOP = 0.26;
const EYE_BAND_BOTTOM = 0.46;

function clamp(value, low = 0, high = 1) {
  return Math.max(low, Math.min(high, value));
}

function safeDivide(numerator, denominator, fallback = 0) {
  if (Math.abs(denominator) < 1e-6) return fallback;
  return numerator / denominator;
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** The eye band of the aligned crop. */
function eyeBand(gray, width, height) {
  const top = Math.floor(height * EYE_BAND_TOP);
  const bottom = Math.floor(height * EYE_BAND_BOTTOM);
  return { top, bottom, rows: Math.max(0, bottom - top), width };
}

/**
 * Horizontal gaze proxy: the darkest column of the eye band drifts towards
 * the pupil, so the brightness centroid moves away from the centre when the
 * person looks sideways. Returns a value in [-1, 1].
 */
function gazeOffset(gray, width, height) {
  const band = eyeBand(gray, width, height);
  if (!band.rows) return 0;
  const mid = Math.floor(band.width / 2);
  const offsets = [];

  const regions = [
    [0, mid],
    [mid, band.width],
  ];

  regions.forEach(([x0, x1]) => {
    if (x1 <= x0) return;
    const columns = [];
    for (let x = x0; x < x1; x += 1) {
      let total = 0;
      for (let y = band.top; y < band.bottom; y += 1) {
        total += gray[y * width + x];
      }
      columns.push(total / band.rows);
    }
    const mean = columns.reduce((sum, value) => sum + value, 0) / columns.length;
    let weightSum = 0;
    let weighted = 0;
    columns.forEach((value, index) => {
      const weight = Math.max(0, mean - value);
      weightSum += weight;
      weighted += weight * (x0 + index);
    });
    if (weightSum <= 1e-6) {
      offsets.push(0);
      return;
    }
    const centroid = weighted / weightSum;
    const centre = (x0 + x1) / 2;
    const span = Math.max((x1 - x0) / 2, 1);
    offsets.push(clamp((centroid - centre) / span, -1, 1));
  });

  if (!offsets.length) return 0;
  return offsets.reduce((sum, value) => sum + value, 0) / offsets.length;
}

/**
 * Eye openness proxy: an open eye spreads its dark pixels over a taller
 * vertical range than a closed eye.
 */
function eyeOpenness(gray, width, height) {
  const band = eyeBand(gray, width, height);
  if (!band.rows) return 0;
  const mid = Math.floor(band.width / 2);
  const spreads = [];

  [
    [0, mid],
    [mid, band.width],
  ].forEach(([x0, x1]) => {
    if (x1 <= x0) return;
    let total = 0;
    let count = 0;
    for (let y = band.top; y < band.bottom; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        total += gray[y * width + x];
        count += 1;
      }
    }
    if (!count) {
      spreads.push(0);
      return;
    }
    const mean = total / count;
    let variance = 0;
    for (let y = band.top; y < band.bottom; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const delta = gray[y * width + x] - mean;
        variance += delta * delta;
      }
    }
    const std = Math.sqrt(variance / count);
    const threshold = mean - 0.6 * std;

    let first = -1;
    let last = -1;
    for (let y = band.top; y < band.bottom; y += 1) {
      let dark = false;
      for (let x = x0; x < x1; x += 1) {
        if (gray[y * width + x] < threshold) {
          dark = true;
          break;
        }
      }
      if (dark) {
        if (first === -1) first = y - band.top;
        last = y - band.top;
      }
    }
    if (first === -1) {
      spreads.push(0);
      return;
    }
    const spread = (last - first + 1) / Math.max(height, 1);
    spreads.push(clamp(spread / 0.6));
  });

  if (!spreads.length) return 0;
  return spreads.reduce((sum, value) => sum + value, 0) / spreads.length;
}

/** Roll / yaw / pitch proxies derived from the five landmarks. */
function headGeometry(landmarks) {
  const rightEye = landmarks[0];
  const leftEye = landmarks[1];
  const nose = landmarks[2];
  const rightMouth = landmarks[3];
  const leftMouth = landmarks[4];

  const eyeMidX = (rightEye[0] + leftEye[0]) / 2;
  const eyeMidY = (rightEye[1] + leftEye[1]) / 2;
  const mouthMidY = (rightMouth[1] + leftMouth[1]) / 2;
  const roll = (Math.atan2(leftEye[1] - rightEye[1], leftEye[0] - rightEye[0]) * 180) / Math.PI;
  const interocular = distance(rightEye, leftEye);
  const mouthWidth = distance(rightMouth, leftMouth);
  const faceWidth = Math.max(mouthWidth, interocular, 1);
  const eyeToMouth = Math.max(mouthMidY - eyeMidY, 1);

  const yawRatio = safeDivide(nose[0] - eyeMidX, faceWidth);
  const yaw = (Math.asin(clamp(yawRatio * 1.35, -1, 1)) * 180) / Math.PI;
  const pitchRatio = safeDivide(nose[1] - eyeMidY, eyeToMouth);
  const pitch = (pitchRatio - 0.5) * 110;

  return { roll, yaw, pitch };
}

function classifyHeadPose(roll, yaw, pitch) {
  if (Math.abs(roll) > 18) return 'tilted';
  if (yaw > 20) return 'turned_left';
  if (yaw < -20) return 'turned_right';
  if (pitch < -18) return 'bowed';
  if (pitch > 18) return 'raised';
  return 'upright';
}

function classifyGaze(offset, pitch) {
  if (pitch < -22) return 'down';
  if (pitch > 22) return 'up';
  if (offset > 0.3) return 'right';
  if (offset < -0.3) return 'left';
  return 'forward';
}

function classifyPosture(verticalOffset, faceAreaRatio) {
  if (faceAreaRatio < 0.012 && verticalOffset > 0.12) return 'slouched';
  if (verticalOffset > 0.18 || faceAreaRatio < 0.006) return 'leaning';
  return 'upright';
}

/**
 * Score one face.
 *
 * @param landmarks       the five landmarks in frame coordinates
 * @param box             [x, y, width, height] in frame coordinates
 * @param frame           { width, height }
 * @param aligned         the aligned 112x112 crop (may be null)
 * @param phoneDetected   whether a mobile phone is associated with this student
 * @param phoneConfidence detection confidence for the mobile phone (0..1)
 * @param phoneBox        [x, y, width, height] of the detected mobile phone
 */
export function scoreEngagement({
  landmarks,
  box,
  frame,
  aligned,
  weights = DEFAULT_WEIGHTS,
  phoneDetected = false,
  phoneConfidence = 0,
  phoneBox = null,
  daiseeScores = null,
}) {
  const [, y, width, height] = box;
  const faceAreaRatio = safeDivide(width * height, frame.width * frame.height);
  const verticalOffset = safeDivide(y + height / 2, frame.height);
  const faceVisible = width > 0 && height > 0;

  const geometry = headGeometry(landmarks);
  const { roll, yaw, pitch } = geometry;

  let offset = 0;
  let openness = 0;
  if (aligned) {
    const gray = toGrayscale(aligned);
    offset = gazeOffset(gray, ALIGNED_SIZE, ALIGNED_SIZE);
    openness = eyeOpenness(gray, ALIGNED_SIZE, ALIGNED_SIZE);
  }

  const poseScore = clamp(
    0.2 * Math.exp(-((roll / 30) ** 2)) +
      0.45 * Math.exp(-((yaw / 45) ** 2)) +
      0.35 * Math.exp(-((pitch / 35) ** 2))
  );
  const gazeScore = aligned ? clamp(1 - Math.abs(offset) / 0.7) : 0.75;
  const visibilityScore = faceVisible ? clamp(faceAreaRatio / 0.025) : 0;
  const alertnessScore = aligned ? clamp(openness / 0.55) : 0.75;

  const total =
    weights.pose * poseScore +
    weights.gaze * gazeScore +
    weights.visibility * visibilityScore +
    weights.alertness * alertnessScore;
  const weightSum = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;
  const heuristicScore = 100 * clamp(total / weightSum);

  // Use the trained DAiSEE MultiScale Temporal Affective CNN directly whenever
  // loaded; fall back to the geometric heuristic only if the model is unavailable.
  const hasModel = Boolean(daiseeScores && Number.isFinite(daiseeScores.engagement));
  const rawEngagementScore = hasModel
    ? 100 * clamp(daiseeScores.engagement)
    : heuristicScore;

  const usingPhone = Boolean(phoneDetected);
  // Active mobile phone usage overrides head/gaze score so the student is
  // reliably classified as Not Engaged (Low attention band).
  const engagementScore = usingPhone
    ? Math.min(rawEngagementScore * 0.25, 22)
    : rawEngagementScore;

  let attentionLevel = 'Low';
  if (!usingPhone) {
    if (engagementScore >= HIGH_THRESHOLD * 100) attentionLevel = 'High';
    else if (engagementScore >= LOW_THRESHOLD * 100) attentionLevel = 'Medium';
  }

  const engaged = !usingPhone && engagementScore >= LOW_THRESHOLD * 100;
  const engagementStatus = usingPhone
    ? 'Not Engaged'
    : attentionLevel === 'Low'
    ? 'Not Engaged'
    : attentionLevel === 'Medium'
    ? 'Moderately Engaged'
    : 'Engaged';

  let distractionReason = null;
  if (usingPhone) distractionReason = 'Using mobile phone';
  else if (aligned && openness < 0.3) distractionReason = 'Drowsy / eyes low';
  else if (attentionLevel === 'Low') distractionReason = 'Head or gaze off-task';

  const heuristicBoredom =
    100 *
    clamp(
      1 -
        (0.45 * poseScore + 0.35 * gazeScore + 0.2 * alertnessScore)
    );
  const profile = clamp(Math.abs(yaw) / 45);
  const heuristicConfusion = 100 * clamp(0.6 * profile + 0.4 * (1 - gazeScore));

  const boredomScore = hasModel
    ? 100 * clamp(daiseeScores.boredom)
    : heuristicBoredom;
  const confusionScore = hasModel
    ? 100 * clamp(daiseeScores.confusion)
    : heuristicConfusion;
  const frustrationScore = hasModel
    ? 100 * clamp(daiseeScores.frustration)
    : 0;

  return {
    engagement_score: Math.round(engagementScore * 100) / 100,
    raw_engagement_score: Math.round(rawEngagementScore * 100) / 100,
    heuristic_engagement_score: Math.round(heuristicScore * 100) / 100,
    scoring_source: hasModel ? 'daisee_tfjs' : 'heuristic_fallback',
    daisee_scores: hasModel
      ? {
          boredom: Math.round(daiseeScores.boredom * 10000) / 10000,
          engagement: Math.round(daiseeScores.engagement * 10000) / 10000,
          confusion: Math.round(daiseeScores.confusion * 10000) / 10000,
          frustration: Math.round(daiseeScores.frustration * 10000) / 10000,
          sequence_frames: daiseeScores.sequence_frames ?? 1,
        }
      : null,
    attention_level: attentionLevel,
    engaged,
    engagement_status: engagementStatus,
    distraction_reason: distractionReason,
    head_pose: classifyHeadPose(roll, yaw, pitch),
    gaze_direction: classifyGaze(offset, pitch),
    posture: classifyPosture(verticalOffset, faceAreaRatio),
    face_visible: faceVisible,
    drowsy: aligned ? openness < 0.3 : false,
    phone_detected: usingPhone,
    phone_confidence: usingPhone ? Math.round(phoneConfidence * 10000) / 10000 : 0,
    phone_box: usingPhone ? phoneBox : null,
    roll_deg: Math.round(roll * 100) / 100,
    yaw_deg: Math.round(yaw * 100) / 100,
    pitch_deg: Math.round(pitch * 100) / 100,
    gaze_offset: Math.round(offset * 10000) / 10000,
    eye_openness: Math.round(openness * 10000) / 10000,
    face_area_ratio: Math.round(faceAreaRatio * 1e6) / 1e6,
    vertical_offset: Math.round(verticalOffset * 10000) / 10000,
    pose_score: Math.round(poseScore * 10000) / 10000,
    gaze_score: Math.round(gazeScore * 10000) / 10000,
    visibility_score: Math.round(visibilityScore * 10000) / 10000,
    alertness_score: Math.round(alertnessScore * 10000) / 10000,
    boredom_score: Math.round(boredomScore * 100) / 100,
    confusion_score: Math.round(confusionScore * 100) / 100,
    frustration_score: Math.round(frustrationScore * 100) / 100,
  };
}

/**
 * Composite capture quality (0-100) for a registered sample.
 * Detection confidence dominates, then face size, sharpness and exposure.
 */
export function computeQuality({ score, width, height, blur, brightness }) {
  const scorePart = clamp(score, 0, 1) * 100;
  const sizePart = Math.min(1, Math.min(width, height) / 200) * 100;
  const blurPart = Math.min(1, Math.max(0, blur) / 300) * 100;
  const brightnessPart = Math.max(0, 100 - (Math.abs(brightness - 128) / 128) * 100);
  const quality =
    0.45 * scorePart + 0.25 * sizePart + 0.2 * blurPart + 0.1 * brightnessPart;
  return Math.round(clamp(quality, 0, 100) * 100) / 100;
}

/** Human readable hints for a low quality capture. */
export function buildWarnings({ score, width, height, blur, brightness, quality }) {
  const warnings = [];
  if (score < 0.85) warnings.push('Low detection confidence; face the camera directly.');
  if (Math.min(width, height) < 120) warnings.push('Face is small; move closer to the camera.');
  if (blur < 80) warnings.push('Image looks soft or blurry; hold still.');
  if (brightness < 50) warnings.push('Lighting is too dark; add front lighting.');
  else if (brightness > 205) warnings.push('Lighting is too bright; reduce backlight/glare.');
  if (quality < 60) warnings.push('Capture quality is below the recommended level.');
  return warnings;
}

/** Blur + brightness of an aligned crop, used by the capture quality score. */
export function measureQuality(aligned) {
  const gray = toGrayscale(aligned);
  return {
    blur: Math.round(laplacianVariance(gray, aligned.width, aligned.height) * 100) / 100,
    brightness: Math.round(meanBrightness(aligned) * 100) / 100,
  };
}
