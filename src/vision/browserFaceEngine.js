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

export const DETECTOR_URL = `${process.env.PUBLIC_URL}/models/face_detection_yunet_2023mar.onnx`;
export const RECOGNIZER_URL = `${process.env.PUBLIC_URL}/models/face_recognition_sface_2021dec.onnx`;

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
 * Create the engine. Resolves once both models are ready.
 */
export async function loadFaceEngine(options = {}) {
  const [detectorBuffer, recognizerBuffer] = await Promise.all([
    fetchModel(DETECTOR_URL),
    fetchModel(RECOGNIZER_URL),
  ]);

  const [detectorSession, recognizerSession] = await Promise.all([
    ort.InferenceSession.create(detectorBuffer, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    }),
    ort.InferenceSession.create(recognizerBuffer, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    }),
  ]);

  return createFaceEngine({
    ort,
    detectorSession,
    recognizerSession,
    ...options,
  });
}
