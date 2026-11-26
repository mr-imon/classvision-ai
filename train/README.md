# DAiSEE Engagement Model — Training Guide

## Quick Start

```bash
# 1. Training environment (TensorFlow + MediaPipe)
cd train
python3.10 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pip install "mediapipe==0.10.21" "protobuf<5" "opencv-python==4.11.0.86"

# 2. Conversion environment (TensorFlow.js) - see "Why two environments" below
python3.10 -m venv .venv-tfjs
.venv-tfjs/bin/pip install "tensorflow==2.19.0" "tensorflowjs==4.22.0" "ydf==0.16.0" "protobuf>=6.31.1"

# 3. Train (quick = 300 clips, ~2 min) and export to ../public/model
TFJS_PYTHON="$PWD/.venv-tfjs/bin/python" .venv/bin/python train_engagement_model.py --quick

# 4. Full training (all ~6,280 labelled clips, ~40 min on CPU)
TFJS_PYTHON="$PWD/.venv-tfjs/bin/python" .venv/bin/python train_engagement_model.py
```

After training, the model is saved to `../public/model/model.json` and is
picked up by the React app (`npm start`).

> Use **Python 3.10**. MediaPipe does not publish wheels for newer
> interpreters.

## Why two environments

| Package | Needs | Conflict |
|---------|-------|----------|
| `mediapipe` | `protobuf < 5` | the `mediapipe.solutions.face_mesh` API used for the landmarks |
| `tensorflowjs` | `protobuf >= 6.31` (through `tensorflow-decision-forests`) | the TF.js converter |

One interpreter cannot satisfy both, so the trainer runs in `.venv` and the
converter runs in `.venv-tfjs`. The trainer calls the converter with
`TFJS_PYTHON`:

```bash
TFJS_PYTHON="$PWD/.venv-tfjs/bin/python" .venv/bin/python train_engagement_model.py --quick
```

Two more things the trainer works around:

* The DAiSEE label header ends with a trailing space (`"Frustration "`), so the
  column names are normalised before they are read.
* The `tensorflowjs` CLI joins its arguments with spaces and splits them
  again, so a project path that contains a space (this one lives in
  `9 Semester`) breaks it. The exported SavedModel is therefore staged in a
  space-free temporary directory before the conversion.

## Options

```bash
python train_engagement_model.py --quick          # 300 clips (fast demo)
python train_engagement_model.py --clips 1500     # a custom number of clips
python train_engagement_model.py                  # every labelled clip
python train_engagement_model.py --out ../public/model
python train_engagement_model.py --zip /path/DAiSEE.zip
```

## What the model does

| Input  | 468 × 3D face landmarks = **1,404 float32 values** |
|--------|-----------------------------------------------------|
| Output | 4 scores in [0, 1]: **Boredom · Engagement · Confusion · Frustration** |

Scores are trained on the [DAiSEE dataset](https://people.iith.ac.in/vineethnb/resources/daisee/index.html) labels (0–3 scale, normalised to 0–1).

## Architecture

```
Input (1404) → BatchNorm → Dense(512, ReLU) → Dropout(0.3)
             → Dense(256, ReLU) → Dropout(0.3)
             → Dense(128, ReLU) → Dropout(0.2)
             → Dense(4, Sigmoid)
```

## Browser inference

The exported TF.js model runs entirely in the browser.
No backend/server required — just `npm start`.

The Live Monitor page:
1. Accesses webcam via `getUserMedia`
2. Runs **MediaPipe FaceMesh** (CDN) → 468 landmarks
3. Feeds landmarks into the **TF.js model** → engagement scores
4. Draws face boxes + score panels on a `<canvas>` overlay in real time

## Checking the exported model

```bash
# the browser path (model.json + shard must be served)
curl -I http://127.0.0.1:3000/model/model.json
curl -I http://127.0.0.1:3000/model/group1-shard1of1.bin

# or load it with TF.js in Node
node -e "
const tf = require('@tensorflow/tfjs');
tf.loadGraphModel('http://127.0.0.1:3000/model/model.json').then(async (m) => {
  const out = await m.executeAsync(tf.tensor2d(new Float32Array(1404).fill(0.5), [1, 1404]));
  console.log(Array.from(await (Array.isArray(out) ? out[0] : out).data()));
});
"
```

`../public/model/meta.json` records the validation error of the run that
produced the shipped model.
