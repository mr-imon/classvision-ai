"""
DAiSEE Engagement Model Trainer
=================================
Trains a facial-landmark-based engagement classifier on the DAiSEE dataset
and exports a TensorFlow.js model for in-browser inference.

Usage:
    python train_engagement_model.py [--quick] [--zip PATH]

    --quick  : Sample only 300 clips for a fast demo (~2 min).  Default: all.
    --zip    : Path to DAiSEE.zip.  Default: ../DAiSEE.zip

Output:
    ../public/model/model.json   (TF.js graph-model)
"""

import os, sys, argparse, zipfile, tempfile, io, csv, random, shutil, json, subprocess
import numpy as np
import cv2
import mediapipe as mp
import tensorflow as tf
from pathlib import Path

# ─── CLI ──────────────────────────────────────────────────────────────────────
parser = argparse.ArgumentParser()
parser.add_argument("--quick", action="store_true",
                    help="Use only 300 clips for a quick demo run")
parser.add_argument("--zip", default=str(Path(__file__).parent.parent / "DAiSEE.zip"),
                    help="Path to DAiSEE.zip")
parser.add_argument("--clips", type=int, default=0,
                    help="Number of clips to use (0 = all of them)")
parser.add_argument("--out", default=str(Path(__file__).parent.parent / "public" / "model"),
                    help="Output directory for the TF.js model")
args = parser.parse_args()

ZIP_PATH    = args.zip
FRAMES_PER_CLIP = 3        # frames sampled per 10-sec clip
EPOCHS      = 25
BATCH_SIZE  = 64
QUICK_N     = 300          # clips used in --quick mode
OUT_DIR     = args.out

# ─── MediaPipe FaceMesh ───────────────────────────────────────────────────────
mp_face_mesh = mp.solutions.face_mesh
N_LANDMARKS  = 468
FEATURE_DIM  = N_LANDMARKS * 3   # x, y, z per landmark

def extract_landmarks_from_frame(frame, face_mesh):
    """Return (1404,) float32 array or None if no face detected."""
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    results = face_mesh.process(rgb)
    if results.multi_face_landmarks:
        lm = results.multi_face_landmarks[0].landmark
        arr = np.array([[l.x, l.y, l.z] for l in lm], dtype=np.float32)
        return arr.flatten()
    return None


def clip_features(tmp_path, face_mesh):
    """
    Sample FRAMES_PER_CLIP frames from a video file and return the
    mean landmark vector.  Returns None if no face was found.
    """
    cap = cv2.VideoCapture(tmp_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    feats = []
    if total > 0:
        indices = np.linspace(0, max(total - 1, 0), FRAMES_PER_CLIP, dtype=int)
        for idx in indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
            ret, frame = cap.read()
            if ret:
                lm = extract_landmarks_from_frame(frame, face_mesh)
                if lm is not None:
                    feats.append(lm)
    cap.release()
    return np.mean(feats, axis=0) if feats else None


# ─── Load labels ─────────────────────────────────────────────────────────────
print(f"\n📂  Opening dataset ZIP: {ZIP_PATH}")
zf = zipfile.ZipFile(ZIP_PATH, 'r')

# Read both train + validation labels
def read_labels_from_zip(zf, csv_path):
    rows = {}
    with zf.open(csv_path) as f:
        text = f.read().decode('utf-8')
        reader = csv.DictReader(io.StringIO(text))
        # The DAiSEE header ends with a trailing space ("Frustration "), so the
        # column names have to be normalised before they can be looked up.
        reader.fieldnames = [name.strip() for name in (reader.fieldnames or [])]
        for row in reader:
            clip_id = row['ClipID'].strip().replace('.avi', '')
            rows[clip_id] = {
                'boredom'     : int(row['Boredom']),
                'engagement'  : int(row['Engagement']),
                'confusion'   : int(row['Confusion']),
                'frustration' : int(row['Frustration']),
            }
    return rows

train_labels = read_labels_from_zip(zf, 'DAiSEE/Labels/TrainLabels.csv')
val_labels   = read_labels_from_zip(zf, 'DAiSEE/Labels/ValidationLabels.csv')
all_labels   = {**train_labels, **val_labels}
print(f"   Train clips: {len(train_labels)}  |  Val clips: {len(val_labels)}")

# Build a dict: clip_id -> zip_internal_path
all_paths = {}
for name in zf.namelist():
    if name.endswith('.avi'):
        clip_id = Path(name).stem
        all_paths[clip_id] = name

# Filter to clips that have both label and video
available = [(cid, all_paths[cid], all_labels[cid])
             for cid in all_labels if cid in all_paths]
print(f"   Clips with video+label: {len(available)}")

if args.quick:
    random.shuffle(available)
    available = available[:QUICK_N]
    print(f"   --quick mode: using {len(available)} clips")
elif args.clips:
    random.shuffle(available)
    available = available[: args.clips]
    print(f"   using {len(available)} clips")

# ─── Feature extraction ───────────────────────────────────────────────────────
X, y_boredom, y_engagement, y_confusion, y_frustration = [], [], [], [], []

face_mesh = mp_face_mesh.FaceMesh(
    static_image_mode=True,
    max_num_faces=1,
    refine_landmarks=False,
    min_detection_confidence=0.4
)

tmp_dir = tempfile.mkdtemp()
total   = len(available)
found   = 0

print(f"\n🔍  Extracting features from {total} clips …")
for i, (clip_id, zip_path, labels) in enumerate(available):
    if (i + 1) % 50 == 0 or i == 0:
        print(f"   [{i+1}/{total}]  found={found}  "
              f"({100*(i+1)//total}%)", flush=True)

    tmp_file = os.path.join(tmp_dir, f"{clip_id}.avi")
    try:
        with zf.open(zip_path) as src, open(tmp_file, 'wb') as dst:
            dst.write(src.read())

        feats = clip_features(tmp_file, face_mesh)
        if feats is not None:
            X.append(feats)
            # Normalize labels 0–3 → 0–1
            y_boredom.append(labels['boredom']     / 3.0)
            y_engagement.append(labels['engagement'] / 3.0)
            y_confusion.append(labels['confusion']  / 3.0)
            y_frustration.append(labels['frustration'] / 3.0)
            found += 1
    except Exception as e:
        pass
    finally:
        if os.path.exists(tmp_file):
            os.remove(tmp_file)

shutil.rmtree(tmp_dir, ignore_errors=True)
face_mesh.close()
print(f"\n✅  Features extracted: {found}/{total} clips had detectable faces")

if found < 10:
    print("❌  Not enough samples found. Try running without --quick "
          "or check that the ZIP path is correct.")
    sys.exit(1)

X  = np.array(X,  dtype=np.float32)
Y  = np.stack([y_boredom, y_engagement, y_confusion, y_frustration], axis=1).astype(np.float32)

# Shuffle + split
perm  = np.random.permutation(len(X))
X, Y  = X[perm], Y[perm]
split = int(0.85 * len(X))
X_tr, X_val = X[:split], X[split:]
Y_tr, Y_val = Y[:split], Y[split:]
print(f"   Train: {len(X_tr)}  |  Val: {len(X_val)}")

# ─── Model ────────────────────────────────────────────────────────────────────
print("\n🏗️  Building model …")
model = tf.keras.Sequential([
    tf.keras.layers.Input(shape=(FEATURE_DIM,)),
    tf.keras.layers.BatchNormalization(),
    tf.keras.layers.Dense(512, activation='relu'),
    tf.keras.layers.Dropout(0.3),
    tf.keras.layers.Dense(256, activation='relu'),
    tf.keras.layers.Dropout(0.3),
    tf.keras.layers.Dense(128, activation='relu'),
    tf.keras.layers.Dropout(0.2),
    tf.keras.layers.Dense(4, activation='sigmoid'),   # [boredom, engagement, confusion, frustration]
], name='engagement_model')

model.compile(
    optimizer=tf.keras.optimizers.Adam(1e-3),
    loss='mse',
    metrics=['mae']
)
model.summary()

# ─── Train ────────────────────────────────────────────────────────────────────
print(f"\n🚀  Training for {EPOCHS} epochs …")
history = model.fit(
    X_tr, Y_tr,
    validation_data=(X_val, Y_val),
    epochs=EPOCHS,
    batch_size=BATCH_SIZE,
    callbacks=[
        tf.keras.callbacks.EarlyStopping(
            monitor='val_loss', patience=5, restore_best_weights=True
        ),
        tf.keras.callbacks.ReduceLROnPlateau(
            monitor='val_loss', factor=0.5, patience=3
        ),
    ],
    verbose=1,
)

val_mae = min(history.history['val_mae'])
print(f"\n🏆  Best val MAE: {val_mae:.4f}  (scale 0–1, so ~{val_mae*3:.2f} on 0–3 scale)")

# ─── Save Keras model → convert to TF.js ─────────────────────────────────────
keras_path = str(Path(__file__).parent / "engagement_model_keras")
print(f"\n💾  Saving Keras model to {keras_path} …")
if hasattr(model, "export"):
    # Keras 3: SavedModel export (this is what the TF.js converter reads).
    model.export(keras_path)
else:
    model.save(keras_path)

os.makedirs(OUT_DIR, exist_ok=True)
print(f"\U0001f504  Converting to TF.js at {OUT_DIR} …")
# The converter needs the full tensorflowjs stack, which can live in its own
# virtualenv (mediapipe and tensorflowjs disagree about the protobuf
# version). Point TFJS_PYTHON at that interpreter to use it.
converter_python = os.environ.get("TFJS_PYTHON", sys.executable)
# Prefer the console script: "python -m tensorflowjs.converters.converter"
# mis-parses the two positional paths in some releases.
console_script = os.path.join(
    os.path.dirname(os.path.abspath(converter_python)), "tensorflowjs_converter"
)
if os.path.exists(console_script):
    converter = f'"{console_script}"'
else:
    converter = f'"{converter_python}" -m tensorflowjs.converters.converter'

# The tensorflowjs CLI joins its arguments with spaces and splits them again,
# so a path that contains a space (this project lives in "9 Semester") breaks
# it. The model is therefore staged in a space-free temporary directory.
staging_root = tempfile.mkdtemp(prefix="classvision_saved_model_")
staged_model = os.path.join(staging_root, "saved_model")
staged_output = os.path.join(staging_root, "tfjs")
shutil.copytree(keras_path, staged_model)
convert_cmd = (
    f'{converter} '
    f'--input_format=tf_saved_model '
    f'--output_format=tfjs_graph_model '
    f'"saved_model" "tfjs"'
)
print(f"    {convert_cmd}  (in {staging_root})")
status = subprocess.call(convert_cmd, shell=True, cwd=staging_root)
if status != 0 or not os.path.exists(os.path.join(staged_output, "model.json")):
    shutil.rmtree(staging_root, ignore_errors=True)
    raise SystemExit(
        "TF.js conversion failed. Install tensorflowjs in this interpreter, or "
        "point TFJS_PYTHON at one that has it."
    )
for name in os.listdir(staged_output):
    shutil.copy(os.path.join(staged_output, name), os.path.join(OUT_DIR, name))
shutil.rmtree(staging_root, ignore_errors=True)

# Save metadata for the browser
meta = {
    "inputs"  : ["face_landmarks_flat"],
    "outputs" : ["boredom", "engagement", "confusion", "frustration"],
    "n_landmarks": N_LANDMARKS,
    "feature_dim": FEATURE_DIM,
    "label_scale": 3,
    "val_mae" : round(float(val_mae), 4),
    "clips_used": found,
}
with open(os.path.join(OUT_DIR, "meta.json"), "w") as f:
    json.dump(meta, f, indent=2)

print(f"\n✅  Done!  Model saved to: {OUT_DIR}")
print(f"   model.json + shards + meta.json ready for the browser.")
