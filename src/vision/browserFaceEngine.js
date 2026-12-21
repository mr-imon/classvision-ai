/**
 * Loads the face models in the browser.
 *
 * onnxruntime-web runs the ONNX models through WebAssembly, so the whole
 * recognition pipeline lives in the page — there is no server process to
 * start. The model files and the WebAssembly runtime are served from
 * `public/`, so the app works offline once the page is loaded.
 */

import * as ort from 'onnxruntime-web';
import { createFaceEngine, DEFAULT_MATCH_THRESHOLD } from './faceEngine.js';
import { loadTfEngagementModel } from './tfEngagement.js';

export const DETECTOR_URL = `${process.env.PUBLIC_URL}/models/face_detection_yunet_2023mar.onnx`;
export const RECOGNIZER_URL = `${process.env.PUBLIC_URL}/models/face_recognition_sface_2021dec.onnx`;
export const PHONE_DETECTOR_URL = `${process.env.PUBLIC_URL}/models/yolov8n.onnx`;
export const ENGAGEMENT_MODEL_URL = `${process.env.PUBLIC_URL}/model/model.json`;

// The WebAssembly binaries are copied into public/ort by the project script.
ort.env.wasm.wasmPaths = `${process.env.PUBLIC_URL}/ort/`;
// One thread keeps the pipeline usable without cross-origin isolation
// headers (SharedArrayBuffer would otherwise be required).
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

export const MODEL_INFO = {
  detector: 'YuNet',
  detector_version: '2023mar',
  recognizer: 'SFace',
  recognizer_version: '2021dec',
  phone_detector: 'YOLOv8n',
  phone_detector_version: 'coco-80',
  engagement_model: 'MultiScaleTemporalAffectiveCNN',
  engagement_model_version: '2.0.0',
  embedding_dim: 128,
  match_threshold: DEFAULT_MATCH_THRESHOLD,
};

async function fetchModel(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `The face model ${url} could not be loaded (HTTP ${response.status}).`
    );
  }
  return response.arrayBuffer();
}

/**
 * Create the engine. Resolves once the face models (and optional phone model)
 * are ready.
 */
export async function loadFaceEngine(options = {}) {
  const [detectorBuffer, recognizerBuffer, phoneBuffer] = await Promise.all([
    fetchModel(DETECTOR_URL),
    fetchModel(RECOGNIZER_URL),
    fetchModel(PHONE_DETECTOR_URL).catch((err) => {
      console.warn('[ClassVision] Phone detection model unavailable:', err.message);
      return null;
    }),
  ]);

  const sessionOptions = {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  };

  const [detectorSession, recognizerSession, phoneSession, engagementModel] = await Promise.all([
    ort.InferenceSession.create(detectorBuffer, sessionOptions),
    ort.InferenceSession.create(recognizerBuffer, sessionOptions),
    phoneBuffer
      ? ort.InferenceSession.create(phoneBuffer, sessionOptions).catch((err) => {
          console.warn('[ClassVision] Could not initialise phone detection session:', err.message);
          return null;
        })
      : Promise.resolve(null),
    loadTfEngagementModel(ENGAGEMENT_MODEL_URL).catch((err) => {
      console.warn('[ClassVision] DAiSEE engagement model fallback to heuristic:', err.message);
      return null;
    }),
  ]);

  return createFaceEngine({
    ort,
    detectorSession,
    recognizerSession,
    phoneSession,
    engagementModel,
    ...options,
  });
}
