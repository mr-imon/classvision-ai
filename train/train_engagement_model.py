"""
DAiSEE Multi-Scale Temporal Affective Engagement Trainer
======================================================
Trains and benchmarks the improved MultiScale Temporal Affective CNN against
the baseline raw-landmark MLP on the official subject-disjoint DAiSEE splits
(Train=70 subjects, Validation=22 subjects, Test=21 subjects), exports the
best Keras SavedModel, and converts it to TensorFlow.js for browser inference.

Usage:
    TFJS_PYTHON="$PWD/.venv-tfjs/bin/python" .venv/bin/python train_engagement_model.py
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import numpy as np
import tensorflow as tf
from scipy.stats import pearsonr, spearmanr
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, roc_auc_score

from extract_features import DEFAULT_CACHE, DEFAULT_ZIP, FRAMES_PER_CLIP, extract_and_cache
from features import FRAME_FEAT_DIM, GEOM_DIM, N_LANDMARKS, build_dataset_features

TARGET_NAMES = ["boredom", "engagement", "confusion", "frustration"]
TARGET_TITLES = ["Boredom", "Engagement", "Confusion", "Frustration"]
BINARY_THRESHOLDS = {
    "boredom": 2,      # >= 2 (High / Very High boredom)
    "engagement": 2,   # >= 2 (High / Very High engagement)
    "confusion": 1,    # >= 1 (Any noticeable confusion)
    "frustration": 1,  # >= 1 (Any noticeable frustration)
}


def compute_sample_weights(raw_labels: np.ndarray, power: float = 0.30, max_w: float = 2.5) -> np.ndarray:
    """Inverse-frequency power weights averaged across the 4 targets, normalized to mean 1.0."""
    w_mat = np.ones_like(raw_labels, dtype=np.float32)
    for j in range(raw_labels.shape[1]):
        vals, counts = np.unique(raw_labels[:, j], return_counts=True)
        freq = dict(zip(vals, counts))
        max_c = float(max(counts))
        for k in range(len(raw_labels)):
            w_mat[k, j] = min((max_c / float(freq[raw_labels[k, j]])) ** power, max_w)
    sw = w_mat.mean(axis=1)
    return (sw / sw.mean()).astype(np.float32)


def build_baseline_mlp(input_dim: int = 1404) -> tf.keras.Model:
    """Original raw-landmark MLP architecture preserved for apples-to-apples comparison."""
    model = tf.keras.Sequential(
        [
            tf.keras.layers.Input(shape=(input_dim,), name="face_landmarks_flat"),
            tf.keras.layers.BatchNormalization(),
            tf.keras.layers.Dense(512, activation="relu"),
            tf.keras.layers.Dropout(0.3),
            tf.keras.layers.Dense(256, activation="relu"),
            tf.keras.layers.Dropout(0.3),
            tf.keras.layers.Dense(128, activation="relu"),
            tf.keras.layers.Dropout(0.2),
            tf.keras.layers.Dense(4, activation="sigmoid", name="affect_scores"),
        ],
        name="baseline_raw_mlp",
    )
    return model


def build_multiscale_temporal_cnn(
    seq_len: int = FRAMES_PER_CLIP,
    feat_dim: int = FRAME_FEAT_DIM,
) -> tf.keras.Model:
    """
    Multi-Scale Residual Temporal CNN over invariant 3D landmarks + 24 geometric
    affective features + 24 temporal deltas. Uses strictly TF.js-safe layers.
    """
    reg = tf.keras.regularizers.l2(1e-4)
    inp = tf.keras.layers.Input(shape=(seq_len, feat_dim), name="landmark_sequence")
    x = tf.keras.layers.BatchNormalization()(inp)
    x = tf.keras.layers.Dropout(0.15)(x)

    proj = tf.keras.layers.Conv1D(192, 1, activation="relu", kernel_regularizer=reg)(x)
    proj = tf.keras.layers.BatchNormalization()(proj)

    b3 = tf.keras.layers.Conv1D(96, 3, padding="same", activation="relu", kernel_regularizer=reg)(proj)
    b5 = tf.keras.layers.Conv1D(96, 5, padding="same", activation="relu", kernel_regularizer=reg)(proj)
    h = tf.keras.layers.Concatenate()([b3, b5])
    h = tf.keras.layers.BatchNormalization()(h)
    h = tf.keras.layers.Dropout(0.25)(h)
    h = tf.keras.layers.Conv1D(192, 3, padding="same", kernel_regularizer=reg)(h)
    h = tf.keras.layers.BatchNormalization()(h)
    x = tf.keras.layers.Add()([proj, h])
    x = tf.keras.layers.Activation("relu")(x)

    x = tf.keras.layers.Conv1D(128, 3, padding="same", activation="relu", kernel_regularizer=reg)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Dropout(0.25)(x)

    avg_p = tf.keras.layers.GlobalAveragePooling1D()(x)
    max_p = tf.keras.layers.GlobalMaxPooling1D()(x)
    x = tf.keras.layers.Concatenate()([avg_p, max_p])

    x = tf.keras.layers.Dense(128, activation="relu", kernel_regularizer=reg)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Dropout(0.3)(x)
    x = tf.keras.layers.Dense(64, activation="relu", kernel_regularizer=reg)(x)
    out = tf.keras.layers.Dense(4, activation="sigmoid", name="affect_scores")(x)
    return tf.keras.Model(inp, out, name="multiscale_temporal_affective_cnn")


def evaluate_predictions(raw_y_true: np.ndarray, y_pred_norm: np.ndarray) -> dict:
    """Compute regression, rank/linear correlation, binary, and 4-class ordinal metrics."""
    y_true_norm = raw_y_true.astype(np.float32) / 3.0
    per_target = {}
    maes, rmses, rs, rhos, bin_f1s, bin_aucs, cls_accs = [], [], [], [], [], [], []

    for j, name in enumerate(TARGET_NAMES):
        yt = y_true_norm[:, j]
        yp = np.clip(y_pred_norm[:, j], 0.0, 1.0)
        yt_int = raw_y_true[:, j]
        yp_int = np.clip(np.rint(yp * 3.0), 0, 3).astype(int)

        mae = float(np.mean(np.abs(yt - yp)))
        rmse = float(np.sqrt(np.mean((yt - yp) ** 2)))
        r = float(pearsonr(yt, yp)[0]) if np.std(yp) > 1e-6 else 0.0
        rho = float(spearmanr(yt, yp)[0]) if np.std(yp) > 1e-6 else 0.0

        thresh = BINARY_THRESHOLDS[name]
        yt_bin = (yt_int >= thresh).astype(int)
        # Continuous threshold equivalent in [0, 1]
        yp_bin = ((yp * 3.0) >= (thresh - 0.5)).astype(int)
        bin_acc = float(accuracy_score(yt_bin, yp_bin))
        bin_f1 = float(f1_score(yt_bin, yp_bin, average="macro", zero_division=0))
        try:
            bin_auc = float(roc_auc_score(yt_bin, yp)) if len(np.unique(yt_bin)) > 1 else 0.5
        except Exception:
            bin_auc = 0.5

        cls_acc = float(accuracy_score(yt_int, yp_int))
        cls_f1 = float(f1_score(yt_int, yp_int, average="macro", zero_division=0))
        cm = confusion_matrix(yt_int, yp_int, labels=[0, 1, 2, 3]).tolist()

        per_target[name] = {
            "mae_01": round(mae, 5),
            "mae_03": round(mae * 3.0, 4),
            "rmse_01": round(rmse, 5),
            "rmse_03": round(rmse * 3.0, 4),
            "pearson_r": round(r, 4),
            "spearman_rho": round(rho, 4),
            "pred_mean": round(float(np.mean(yp)), 4),
            "pred_std": round(float(np.std(yp)), 4),
            "true_mean": round(float(np.mean(yt)), 4),
            "true_std": round(float(np.std(yt)), 4),
            "binary_threshold": thresh,
            "binary_acc": round(bin_acc, 4),
            "binary_macro_f1": round(bin_f1, 4),
            "binary_roc_auc": round(bin_auc, 4),
            "ordinal_4class_acc": round(cls_acc, 4),
            "ordinal_4class_macro_f1": round(cls_f1, 4),
            "confusion_matrix_4x4": cm,
        }
        maes.append(mae)
        rmses.append(rmse)
        rs.append(r)
        rhos.append(rho)
        bin_f1s.append(bin_f1)
        bin_aucs.append(bin_auc)
        cls_accs.append(cls_acc)

    return {
        "overall": {
            "mae_01": round(float(np.mean(maes)), 5),
            "mae_03": round(float(np.mean(maes) * 3.0), 4),
            "rmse_01": round(float(np.mean(rmses)), 5),
            "rmse_03": round(float(np.mean(rmses) * 3.0), 4),
            "mean_pearson_r": round(float(np.mean(rs)), 4),
            "mean_spearman_rho": round(float(np.mean(rhos)), 4),
            "mean_binary_macro_f1": round(float(np.mean(bin_f1s)), 4),
            "mean_binary_roc_auc": round(float(np.mean(bin_aucs)), 4),
            "mean_4class_acc": round(float(np.mean(cls_accs)), 4),
        },
        "per_target": per_target,
    }


def read_gender_map(zip_path: Path) -> dict[str, str]:
    """Read Males.txt and Females.txt from DAiSEE.zip for subgroup evaluation."""
    gender_map: dict[str, str] = {}
    if not zip_path.exists():
        return gender_map
    with zipfile.ZipFile(zip_path, "r") as zf:
        for fname, g in [("DAiSEE/DataSet/Males.txt", "Male"), ("DAiSEE/DataSet/Females.txt", "Female")]:
            if fname in zf.namelist():
                with zf.open(fname) as f:
                    for line in f.read().decode("utf-8", errors="replace").splitlines():
                        stem = Path(line.strip()).stem
                        if stem:
                            gender_map[stem] = g
    return gender_map


def export_tfjs(model: tf.keras.Model, keras_path: Path, out_dir: Path) -> None:
    """Export SavedModel and convert to TF.js graph model using space-free staging."""
    if keras_path.exists():
        shutil.rmtree(keras_path)
    if hasattr(model, "export"):
        model.export(str(keras_path))
    else:
        model.save(str(keras_path))

    out_dir.mkdir(parents=True, exist_ok=True)
    converter_python = os.environ.get("TFJS_PYTHON", sys.executable)
    console_script = os.path.join(
        os.path.dirname(os.path.abspath(converter_python)), "tensorflowjs_converter"
    )
    if os.path.exists(console_script):
        converter = f'"{console_script}"'
    else:
        converter = f'"{converter_python}" -m tensorflowjs.converters.converter'

    staging_root = tempfile.mkdtemp(prefix="classvision_saved_model_")
    staged_model = os.path.join(staging_root, "saved_model")
    staged_output = os.path.join(staging_root, "tfjs")
    shutil.copytree(keras_path, staged_model)
    convert_cmd = (
        f"{converter} "
        f"--input_format=tf_saved_model "
        f"--output_format=tfjs_graph_model "
        f'"saved_model" "tfjs"'
    )
    print(f"Converting SavedModel to TF.js: {convert_cmd}")
    status = subprocess.call(convert_cmd, shell=True, cwd=staging_root)
    if status != 0 or not os.path.exists(os.path.join(staged_output, "model.json")):
        shutil.rmtree(staging_root, ignore_errors=True)
        raise SystemExit("TF.js conversion failed.")

    for existing in out_dir.glob("group1-shard*"):
        existing.unlink()
    for name in os.listdir(staged_output):
        shutil.copy(os.path.join(staged_output, name), os.path.join(out_dir, name))
    shutil.rmtree(staging_root, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--zip", type=Path, default=DEFAULT_ZIP)
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--reextract", action="store_true")
    parser.add_argument("--epochs", type=int, default=45)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--out", type=Path, default=Path(__file__).parent.parent / "public" / "model")
    parser.add_argument("--report-dir", type=Path, default=Path(__file__).parent / "results")
    args = parser.parse_args()

    tf.keras.utils.set_random_seed(args.seed)
    np.random.seed(args.seed)

    if args.reextract or not args.cache.exists():
        extract_and_cache(zip_path=args.zip, cache_path=args.cache, frames_per_clip=FRAMES_PER_CLIP)

    t0 = time.time()
    data = np.load(args.cache)
    landmarks = data["landmarks"]          # (N, 6, 468, 3)
    raw_labels = data["labels"]            # (N, 4) int in 0..3
    y_norm = raw_labels.astype(np.float32) / 3.0
    splits = data["splits"]
    subjects = data["subjects"]
    clip_ids = data["clip_ids"]
    exts = data["exts"]
    valid_frames = data["valid_frames"]

    tr_m = splits == "Train"
    va_m = splits == "Validation"
    te_m = splits == "Test"

    # Verify zero subject overlap across official splits
    tr_subj = set(subjects[tr_m])
    va_subj = set(subjects[va_m])
    te_subj = set(subjects[te_m])
    assert len(tr_subj & va_subj) == 0, "Subject leakage between Train and Validation!"
    assert len(tr_subj & te_subj) == 0, "Subject leakage between Train and Test!"
    assert len(va_subj & te_subj) == 0, "Subject leakage between Validation and Test!"

    print(
        f"Loaded cache ({len(landmarks)} clips): "
        f"Train={tr_m.sum()} ({len(tr_subj)} subj) | "
        f"Val={va_m.sum()} ({len(va_subj)} subj) | "
        f"Test={te_m.sum()} ({len(te_subj)} subj)"
    )

    # ── 1. Train Baseline Raw-Landmark MLP (apples-to-apples benchmark) ────────
    print("\n[1/2] Training Baseline Raw-Landmark MLP (3-frame mean)...")
    X_raw_mean = landmarks[:, [0, 2, 5], :, :].mean(axis=1).reshape(len(landmarks), -1)
    baseline = build_baseline_mlp(1404)
    baseline.compile(optimizer=tf.keras.optimizers.Adam(1e-3), loss="mse", metrics=["mae"])
    hist_base = baseline.fit(
        X_raw_mean[tr_m],
        y_norm[tr_m],
        validation_data=(X_raw_mean[va_m], y_norm[va_m]),
        epochs=35,
        batch_size=args.batch_size,
        callbacks=[
            tf.keras.callbacks.EarlyStopping(
                monitor="val_loss", patience=6, restore_best_weights=True
            ),
            tf.keras.callbacks.ReduceLROnPlateau(
                monitor="val_loss", factor=0.5, patience=3
            ),
        ],
        verbose=1,
    )
    base_val_pred = baseline.predict(X_raw_mean[va_m], verbose=0)
    base_test_pred = baseline.predict(X_raw_mean[te_m], verbose=0)
    base_val_metrics = evaluate_predictions(raw_labels[va_m], base_val_pred)
    base_test_metrics = evaluate_predictions(raw_labels[te_m], base_test_pred)
    print(
        f"Baseline Test -> MAE={base_test_metrics['overall']['mae_01']:.4f}, "
        f"r={base_test_metrics['overall']['mean_pearson_r']:.4f}"
    )

    # ── 2. Build Engineered Temporal Sequence Features & Train Improved CNN ───
    print("\n[2/2] Building invariant + geometric + temporal features (N, 6, 1452)...")
    X_seq = build_dataset_features(landmarks)
    sample_weights = compute_sample_weights(raw_labels[tr_m], power=0.30, max_w=2.5)

    def augment_batch(x, y, w):
        noise = tf.random.normal(tf.shape(x), stddev=0.015, dtype=tf.float32)
        return x + noise, y, w

    ds_train = (
        tf.data.Dataset.from_tensor_slices((X_seq[tr_m], y_norm[tr_m], sample_weights))
        .shuffle(int(tr_m.sum()), seed=args.seed)
        .batch(args.batch_size)
        .map(augment_batch, num_parallel_calls=tf.data.AUTOTUNE)
        .prefetch(tf.data.AUTOTUNE)
    )

    model = build_multiscale_temporal_cnn(FRAMES_PER_CLIP, FRAME_FEAT_DIM)
    model.compile(
        optimizer=tf.keras.optimizers.AdamW(learning_rate=8e-4, weight_decay=1e-4),
        loss=tf.keras.losses.Huber(delta=0.18),
        metrics=["mae"],
    )
    model.summary()

    hist_imp = model.fit(
        ds_train,
        validation_data=(X_seq[va_m], y_norm[va_m]),
        epochs=args.epochs,
        callbacks=[
            tf.keras.callbacks.EarlyStopping(
                monitor="val_mae", patience=9, restore_best_weights=True, mode="min"
            ),
            tf.keras.callbacks.ReduceLROnPlateau(
                monitor="val_mae", factor=0.5, patience=3, mode="min"
            ),
        ],
        verbose=1,
    )

    imp_train_pred = model.predict(X_seq[tr_m], verbose=0)
    imp_val_pred = model.predict(X_seq[va_m], verbose=0)
    imp_test_pred = model.predict(X_seq[te_m], verbose=0)

    imp_train_metrics = evaluate_predictions(raw_labels[tr_m], imp_train_pred)
    imp_val_metrics = evaluate_predictions(raw_labels[va_m], imp_val_pred)
    imp_test_metrics = evaluate_predictions(raw_labels[te_m], imp_test_pred)

    print(
        f"\nImproved Test -> MAE={imp_test_metrics['overall']['mae_01']:.4f} "
        f"(0-3: {imp_test_metrics['overall']['mae_03']:.3f}), "
        f"RMSE={imp_test_metrics['overall']['rmse_01']:.4f}, "
        f"Mean r={imp_test_metrics['overall']['mean_pearson_r']:.4f}, "
        f"Mean rho={imp_test_metrics['overall']['mean_spearman_rho']:.4f}, "
        f"Mean Bin-AUC={imp_test_metrics['overall']['mean_binary_roc_auc']:.4f}"
    )

    # Subgroup analysis on Test split (Gender & Video Extension)
    gender_map = read_gender_map(args.zip)
    test_clip_ids = clip_ids[te_m]
    test_genders = np.array([gender_map.get(cid, "Unknown") for cid in test_clip_ids])
    test_exts = exts[te_m]
    subgroups = {}
    for g in ["Male", "Female"]:
        gm = test_genders == g
        if gm.sum() > 0:
            subgroups[f"gender_{g.lower()}"] = {
                "n_clips": int(gm.sum()),
                **evaluate_predictions(raw_labels[te_m][gm], imp_test_pred[gm])["overall"],
            }
    for ext in [".avi", ".mp4"]:
        em = test_exts == ext
        if em.sum() > 0:
            subgroups[f"ext_{ext.lstrip('.')}"] = {
                "n_clips": int(em.sum()),
                **evaluate_predictions(raw_labels[te_m][em], imp_test_pred[em])["overall"],
            }

    # Export Keras SavedModel + TF.js GraphModel
    keras_path = Path(__file__).parent / "engagement_model_keras"
    export_tfjs(model, keras_path, args.out)

    # Save browser meta.json
    meta = {
        "model_name": "multiscale_temporal_affective_cnn",
        "model_version": "2.0.0",
        "inputs": ["landmark_sequence"],
        "input_shape": [None, FRAMES_PER_CLIP, FRAME_FEAT_DIM],
        "outputs": TARGET_NAMES,
        "n_landmarks": N_LANDMARKS,
        "sequence_steps": FRAMES_PER_CLIP,
        "geom_dim": GEOM_DIM,
        "feature_dim": FRAME_FEAT_DIM,
        "preprocessing": "nose_centered_iod_scaled_plus_24_geom_plus_24_deltas",
        "label_scale": 3,
        "clips_used": int(len(landmarks)),
        "split_counts": {
            "train": int(tr_m.sum()),
            "validation": int(va_m.sum()),
            "test": int(te_m.sum()),
        },
        "val_mae": imp_val_metrics["overall"]["mae_01"],
        "test_mae": imp_test_metrics["overall"]["mae_01"],
        "test_mean_pearson_r": imp_test_metrics["overall"]["mean_pearson_r"],
        "test_mean_roc_auc": imp_test_metrics["overall"]["mean_binary_roc_auc"],
    }
    with open(args.out / "meta.json", "w") as f:
        json.dump(meta, f, indent=2)

    # Save full experiment report + predictions for PDF generation
    args.report_dir.mkdir(parents=True, exist_ok=True)
    report = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "elapsed_sec": round(time.time() - t0, 1),
        "seed": args.seed,
        "dataset": {
            "total_clips": int(len(landmarks)),
            "train_clips": int(tr_m.sum()),
            "val_clips": int(va_m.sum()),
            "test_clips": int(te_m.sum()),
            "train_subjects": len(tr_subj),
            "val_subjects": len(va_subj),
            "test_subjects": len(te_subj),
            "avi_clips": int((exts == ".avi").sum()),
            "mp4_clips": int((exts == ".mp4").sum()),
            "mean_valid_frames_per_clip": round(float(valid_frames.mean()), 3),
        },
        "architecture": {
            "baseline_params": int(baseline.count_params()),
            "improved_params": int(model.count_params()),
            "input_shape": [FRAMES_PER_CLIP, FRAME_FEAT_DIM],
            "loss": "Huber(delta=0.18) + inverse-freq^0.30 sample weights + Gaussian jitter(0.015)",
            "optimizer": "AdamW(lr=8e-4, weight_decay=1e-4)",
        },
        "histories": {
            "baseline": {k: [float(v) for v in vals] for k, vals in hist_base.history.items()},
            "improved": {k: [float(v) for v in vals] for k, vals in hist_imp.history.items()},
        },
        "metrics": {
            "baseline_val": base_val_metrics,
            "baseline_test": base_test_metrics,
            "improved_train": imp_train_metrics,
            "improved_val": imp_val_metrics,
            "improved_test": imp_test_metrics,
            "improved_test_subgroups": subgroups,
        },
    }
    with open(args.report_dir / "training_report.json", "w") as f:
        json.dump(report, f, indent=2)

    np.savez_compressed(
        args.report_dir / "test_predictions.npz",
        raw_y_test=raw_labels[te_m],
        base_test_pred=base_test_pred,
        imp_test_pred=imp_test_pred,
        test_subjects=subjects[te_m],
        test_clip_ids=test_clip_ids,
        test_genders=test_genders,
        test_exts=test_exts,
    )
    print(f"\nSaved full report to {args.report_dir / 'training_report.json'}")
    print(f"Exported TF.js model to {args.out}")


if __name__ == "__main__":
    main()
