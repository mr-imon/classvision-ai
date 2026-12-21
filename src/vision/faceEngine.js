/**
 * The face engine: detection + embedding + engagement, all in the browser.
 *
 * The engine is deliberately free of any storage or network concern. It
 * receives a frame, runs the two ONNX models and returns plain data. The
 * caller decides what to do with it (register a descriptor, mark attendance,
 * …), and Supabase is the only place anything is stored.
 */

import { detectFaces } from './detector.js';
import {
  buildWarnings,
  computeQuality,
  measureQuality,
  scoreEngagement,
} from './engagement.js';
import { associatePhonesWithFaces, detectPhones } from './phoneDetector.js';
import { cosineSimilarity, embedFace } from './recognizer.js';

export const DEFAULT_MATCH_THRESHOLD = 0.363;

export function createFaceEngine({
  ort,
  detectorSession,
  recognizerSession,
  phoneSession = null,
  engagementModel = null,
  scoreThreshold = 0.5,
  nmsThreshold = 0.3,
  topK = 5000,
  minFaceSize = 60,
  phoneThreshold = 0.25,
  weights,
}) {
  /**
   * Detect faces (and optionally mobile phones) in a frame.
   *
   * @param image                 { width, height, data } — RGBA pixels
   * @param options.embed         also compute the 128-D descriptor
   * @param options.detectPhones  also run YOLOv8n cell-phone detection
   * @param options.phoneThreshold override confidence threshold for cell phones
   */
  async function analyzeFrame(image, options = {}) {
    const {
      embed = true,
      detectPhones: runPhoneDetection = true,
      phoneThreshold: customPhoneThreshold,
    } = options;

    const rawDetections = await detectFaces(ort, detectorSession, image, {
      scoreThreshold,
      nmsThreshold,
      topK,
    });
    const detections = rawDetections.filter((detection) => {
      const [, , width, height] = detection.box;
      return Math.min(width, height) >= minFaceSize;
    });

    const objectResult =
      runPhoneDetection && phoneSession
        ? await detectPhones(ort, phoneSession, image, {
            phoneThreshold: customPhoneThreshold ?? phoneThreshold,
          })
        : { phones: [], persons: [] };

    const { facePhoneMap, unmatchedPhones } = associatePhonesWithFaces(
      detections,
      objectResult
    );

    const faces = [];
    for (let index = 0; index < detections.length; index += 1) {
      const detection = detections[index];
      const [, , width, height] = detection.box;
      const phoneMatch = facePhoneMap.get(index) || null;
      const phoneDetected = Boolean(phoneMatch?.detected);

      const face = {
        score: detection.score,
        box: detection.box,
        landmarks: detection.landmarks,
        embedding: null,
        quality: null,
        blur: null,
        brightness: null,
        warnings: [],
        phone_detected: phoneDetected,
        phone_confidence: phoneMatch?.confidence ?? 0,
        phone_box: phoneMatch?.box ?? null,
        engagement: null,
      };

      let aligned = null;
      if (embed) {
        const result = await embedFace(ort, recognizerSession, image, detection.landmarks);
        if (!result) continue;
        aligned = result.aligned;
        face.embedding = result.embedding;
        const { blur, brightness } = measureQuality(aligned);
        face.blur = blur;
        face.brightness = brightness;
        face.quality = computeQuality({
          score: detection.score,
          width,
          height,
          blur,
          brightness,
        });
        face.warnings = buildWarnings({
          score: detection.score,
          width,
          height,
          blur,
          brightness,
          quality: face.quality,
        });
      }

      let daiseeScores = null;
      if (engagementModel) {
        try {
          daiseeScores = await engagementModel.predictFace(image, detection.box);
        } catch {
          daiseeScores = null;
        }
      }

      face.engagement = scoreEngagement({
        landmarks: detection.landmarks,
        box: detection.box,
        frame: { width: image.width, height: image.height },
        aligned,
        weights,
        phoneDetected,
        phoneConfidence: face.phone_confidence,
        phoneBox: face.phone_box,
        daiseeScores,
      });

      faces.push(face);
    }

    return {
      faces,
      phones: objectResult.phones,
      persons: objectResult.persons,
      unmatchedPhones,
    };
  }

  /**
   * Detect every face in a frame (backwards-compatible array return).
   */
  async function detect(image, options = {}) {
    const { faces } = await analyzeFrame(image, {
      detectPhones: false,
      ...options,
    });
    return faces;
  }

  /**
   * Match the detected faces against a roster of stored descriptors.
   *
   * The identity fields are only revealed when the similarity crosses the
   * threshold, so a face that is not in the roster stays anonymous.
   */
  function match(faces, candidates, threshold = DEFAULT_MATCH_THRESHOLD) {
    return faces.map((face) => {
      let best = null;
      let bestSimilarity = -2;
      for (const candidate of candidates) {
        const similarity = face.embedding
          ? cosineSimilarity(face.embedding, candidate.embedding)
          : -1;
        if (similarity > bestSimilarity) {
          bestSimilarity = similarity;
          best = candidate;
        }
      }
      const matched = Boolean(best) && bestSimilarity >= threshold;
      return {
        ...face,
        student_id: matched ? best.student_id : null,
        full_name: matched ? best.full_name : null,
        external_id: matched ? best.external_id : null,
        similarity: best ? Math.round(bestSimilarity * 10000) / 10000 : null,
        matched,
      };
    });
  }

  /** The single best face of a frame — used by the registration screen. */
  async function bestFace(image) {
    const faces = await detect(image, { embed: true });
    if (!faces.length) return null;
    return faces.reduce((best, face) => (face.score > best.score ? face : best));
  }

  return {
    analyzeFrame,
    detect,
    match,
    bestFace,
    hasPhoneDetector: Boolean(phoneSession),
    hasEngagementModel: Boolean(engagementModel),
  };
}
