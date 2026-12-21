#!/usr/bin/env node
/**
 * Copy the runtime files the browser needs into `public/`.
 *
 * 1. `public/ort/`   - the onnxruntime-web WebAssembly binaries.
 * 2. `public/models/` - the YuNet detector and the SFace recogniser.
 *
 * The ONNX models are fetched from the OpenCV Zoo (they are not in npm).
 * They are already committed under `public/models/`, so this script only has
 * to download them when they are missing.
 *
 * Usage:  npm run copy-models
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');

const root = path.resolve(__dirname, '..');
const ortSource = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
const ortTarget = path.join(root, 'public', 'ort');
const modelTarget = path.join(root, 'public', 'models');

const WASM_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
];

const MODELS = [
  {
    file: 'face_detection_yunet_2023mar.onnx',
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx',
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    size: 232589,
  },
  {
    file: 'face_recognition_sface_2021dec.onnx',
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx',
    sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
    size: 38696353,
  },
  {
    file: 'yolov8n.onnx',
    url: 'https://huggingface.co/SpotLab/YOLOv8Detection/resolve/3005c6751fb19cdeb6b10c066185908faf66a097/yolov8n.onnx',
    sha256: 'dd48a79dd7fec8ca25fde4eca742ff7bca23b27e2e903eb23bc1d9f83a459bd2',
    size: 12769720,
  },
];

function copyWasm() {
  if (!fs.existsSync(ortSource)) {
    console.error('onnxruntime-web is not installed. Run `npm install` first.');
    return false;
  }
  fs.mkdirSync(ortTarget, { recursive: true });
  let copied = 0;
  for (const name of WASM_FILES) {
    const from = path.join(ortSource, name);
    if (!fs.existsSync(from)) continue;
    fs.copyFileSync(from, path.join(ortTarget, name));
    copied += 1;
  }
  console.log(`public/ort: ${copied} WebAssembly file(s) copied`);
  return true;
}

function download(url, target) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { followRedirects: true }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        resolve(download(response.headers.location, target));
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode} for ${url}`));
        return;
      }
      const file = fs.createWriteStream(target);
      response.pipe(file);
      file.on('finish', () => file.close(() => resolve(true)));
      file.on('error', reject);
    });
    request.on('error', reject);
  });
}

function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

/** A file is only accepted when its size and checksum match the pinned ones. */
function isValid(file, model) {
  try {
    if (fs.statSync(file).size !== model.size) return false;
    return sha256Of(file) === model.sha256;
  } catch {
    return false;
  }
}

async function copyModels() {
  fs.mkdirSync(modelTarget, { recursive: true });
  for (const model of MODELS) {
    const target = path.join(modelTarget, model.file);
    if (isValid(target, model)) {
      console.log(`public/models: ${model.file} already there`);
      continue;
    }
    process.stdout.write(`public/models: downloading ${model.file} … `);
    try {
      await download(model.url, target);
      if (!isValid(target, model)) {
        console.log('failed');
        console.error(`  ${model.file} does not match the pinned checksum.`);
        fs.unlinkSync(target);
        console.error(`  Download it manually into public/models/${model.file}`);
        return false;
      }
      console.log('done');
    } catch (error) {
      console.log('failed');
      console.error(`  ${error.message}`);
      console.error(`  Download it manually into public/models/${model.file}`);
      return false;
    }
  }
  return true;
}

(async () => {
  const wasmOk = copyWasm();
  const modelsOk = await copyModels();
  if (!wasmOk || !modelsOk) {
    console.error('\nSome runtime files are missing. The face pipeline cannot start.');
    process.exit(1);
  }
  console.log('\nReady: the face pipeline runs entirely in the browser.');
})();
