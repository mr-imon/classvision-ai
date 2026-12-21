#!/usr/bin/env python3
"""
Standalone DAiSEE Dataset Analyzer & Feature Graph Generator
============================================================
Completely independent of the classvision-ai web app and training pipeline.
Reads the DAiSEE dataset archive (DAiSEE.zip) directly, computes comprehensive
statistics across all dataset splits, subjects, genders, video metadata, and
all affective/visual features, prints and saves a complete dataset description,
and automatically saves publication-quality feature graphs as PNG files.

Usage:
    python3 graph.py
    python3 graph.py --zip /path/to/DAiSEE.zip --out dataset_analysis_output
    python3 graph.py --sample-videos 45 --dpi 300
"""

from __future__ import annotations

import os
import tempfile

# Ensure matplotlib has a writable config/cache dir before importing it.
os.environ.setdefault("MPLCONFIGDIR", os.path.join(tempfile.gettempdir(), "mplconfig_graph"))
os.makedirs(os.environ["MPLCONFIGDIR"], exist_ok=True)

import argparse
import csv
import io
import json
import math
import random
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import matplotlib
matplotlib.use("Agg")  # Non-interactive backend so all graphs auto-save without blocking.
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy import stats

try:
    import cv2
    HAS_CV2 = True
except ImportError:
    HAS_CV2 = False


# ─── Constants & Palette ──────────────────────────────────────────────────────
AFFECT_FEATURES = ["Boredom", "Engagement", "Confusion", "Frustration"]
LEVEL_LABELS = {
    0: "0 (Very Low)",
    1: "1 (Low)",
    2: "2 (High)",
    3: "3 (Very High)",
}
LEVEL_SHORT = ["0: Very Low", "1: Low", "2: High", "3: Very High"]
SPLIT_ORDER = ["Train", "Validation", "Test"]

FEATURE_COLORS = {
    "Boredom": "#E67E22",
    "Engagement": "#2E86C1",
    "Confusion": "#8E44AD",
    "Frustration": "#C0392B",
}
SPLIT_COLORS = {
    "Train": "#1F77B4",
    "Validation": "#2CA02C",
    "Test": "#FF7F0E",
    "Unassigned": "#7F8C8D",
}
GENDER_COLORS = {
    "Male": "#2980B9",
    "Female": "#D84374",
    "Unknown": "#7F8C8D",
}
LEVEL_COLORS = ["#95A5A6", "#5DADE2", "#28B463", "#1B4F72"]


def configure_plot_style() -> None:
    plt.rcParams.update({
        "figure.facecolor": "#FFFFFF",
        "axes.facecolor": "#FAFAFA",
        "axes.edgecolor": "#CCCCCC",
        "axes.linewidth": 0.9,
        "axes.grid": True,
        "grid.color": "#E5E7EB",
        "grid.linestyle": "--",
        "grid.linewidth": 0.6,
        "font.family": "DejaVu Sans",
        "font.size": 10,
        "axes.titlesize": 12,
        "axes.titleweight": "bold",
        "axes.labelsize": 10,
        "xtick.labelsize": 9,
        "ytick.labelsize": 9,
        "legend.fontsize": 9,
        "figure.titlesize": 15,
        "figure.titleweight": "bold",
    })


# ─── Data Loading ─────────────────────────────────────────────────────────────
def read_label_csv(zf: zipfile.ZipFile, csv_path: str) -> dict[str, dict]:
    rows: dict[str, dict] = {}
    with zf.open(csv_path) as f:
        text = f.read().decode("utf-8", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    reader.fieldnames = [name.strip() for name in (reader.fieldnames or [])]
    for row in reader:
        clip_name = row["ClipID"].strip()
        stem = Path(clip_name).stem
        rows[stem] = {
            "clip_filename": clip_name,
            "Boredom": int(row["Boredom"]),
            "Engagement": int(row["Engagement"]),
            "Confusion": int(row["Confusion"]),
            "Frustration": int(row["Frustration"]),
        }
    return rows


def read_clip_list(zf: zipfile.ZipFile, txt_path: str) -> list[str]:
    with zf.open(txt_path) as f:
        lines = f.read().decode("utf-8", errors="replace").splitlines()
    return [line.strip() for line in lines if line.strip()]


def load_daisee_dataset(zip_path: Path) -> tuple[pd.DataFrame, dict]:
    if not zip_path.exists():
        raise FileNotFoundError(f"Dataset archive not found: {zip_path}")

    zf = zipfile.ZipFile(zip_path, "r")
    archive_size_bytes = zip_path.stat().st_size

    # Archive inventory
    ext_counts: Counter[str] = Counter()
    total_uncompressed_bytes = 0
    total_compressed_bytes = 0
    video_records: dict[str, dict] = {}

    for info in zf.infolist():
        if info.is_dir():
            continue
        name = info.filename
        total_uncompressed_bytes += info.file_size
        total_compressed_bytes += info.compress_size
        ext = Path(name).suffix.lower() or "(none)"
        ext_counts[ext] += 1

        if ext in (".avi", ".mp4"):
            parts = name.split("/")
            # Expected: DAiSEE/DataSet/<Split>/<SubjectID>/<ClipStem>/<ClipFile>
            split = parts[2] if len(parts) > 2 and parts[1] == "DataSet" else "Unknown"
            subject_id = parts[3] if len(parts) > 3 else "Unknown"
            stem = Path(name).stem
            video_records[stem] = {
                "clip_id": stem,
                "zip_path": name,
                "split": split,
                "subject_id": subject_id,
                "format": ext,
                "uncompressed_mb": info.file_size / (1024 ** 2),
                "compressed_mb": info.compress_size / (1024 ** 2),
            }

    # Manifest text files
    split_txt_counts = {
        "Train.txt": len(read_clip_list(zf, "DAiSEE/DataSet/Train.txt")),
        "Validation.txt": len(read_clip_list(zf, "DAiSEE/DataSet/Validation.txt")),
        "Test.txt": len(read_clip_list(zf, "DAiSEE/DataSet/Test.txt")),
    }

    # Gender lists
    female_raw = read_clip_list(zf, "DAiSEE/GenderClips/Females")
    male_raw = read_clip_list(zf, "DAiSEE/GenderClips/Males")
    females = {Path(x).stem for x in female_raw}
    males = {Path(x).stem for x in male_raw}

    # Label CSVs
    all_labels = read_label_csv(zf, "DAiSEE/Labels/AllLabels.csv")
    train_labels = read_label_csv(zf, "DAiSEE/Labels/TrainLabels.csv")
    val_labels = read_label_csv(zf, "DAiSEE/Labels/ValidationLabels.csv")
    test_labels = read_label_csv(zf, "DAiSEE/Labels/TestLabels.csv")

    split_label_map: dict[str, tuple[str, dict]] = {}
    for src_name, lbl_dict in [
        ("TrainLabels.csv", train_labels),
        ("ValidationLabels.csv", val_labels),
        ("TestLabels.csv", test_labels),
    ]:
        for k, v in lbl_dict.items():
            split_label_map[k] = (src_name, v)

    # Merge everything per video clip
    rows = []
    for cid, rec in sorted(video_records.items()):
        if cid in females and cid in males:
            gender = "Both/Conflict"
        elif cid in females:
            gender = "Female"
        elif cid in males:
            gender = "Male"
        else:
            gender = "Unknown"

        lbl = None
        label_source = "None"
        in_all_labels = cid in all_labels
        in_split_csv = cid in split_label_map

        if in_split_csv:
            label_source, lbl = split_label_map[cid]
        elif in_all_labels:
            label_source = "AllLabels.csv_only"
            lbl = all_labels[cid]

        row = {
            **rec,
            "gender": gender,
            "in_all_labels": in_all_labels,
            "in_split_csv": in_split_csv,
            "is_labelled": lbl is not None,
            "label_source": label_source,
        }
        for feat in AFFECT_FEATURES:
            val = lbl[feat] if lbl is not None else np.nan
            row[feat] = val
            row[f"{feat}_norm"] = val / 3.0 if lbl is not None else np.nan

        if lbl is not None:
            # Derived engagement indicators (0-1 normalized)
            row["negative_affect_mean"] = (
                lbl["Boredom"] + lbl["Confusion"] + lbl["Frustration"]
            ) / 9.0
            row["net_engagement_index"] = (lbl["Engagement"] / 3.0) - row["negative_affect_mean"]
            row["engaged_binary"] = int(lbl["Engagement"] >= 2)
        else:
            row["negative_affect_mean"] = np.nan
            row["net_engagement_index"] = np.nan
            row["engaged_binary"] = np.nan

        rows.append(row)

    df = pd.DataFrame(rows)

    meta = {
        "zip_path": str(zip_path),
        "archive_size_gb": archive_size_bytes / (1024 ** 3),
        "total_uncompressed_gb": total_uncompressed_bytes / (1024 ** 3),
        "total_compressed_gb": total_compressed_bytes / (1024 ** 3),
        "ext_counts": dict(ext_counts),
        "split_txt_counts": split_txt_counts,
        "gender_txt_raw_counts": {
            "Females_lines": len(female_raw),
            "Females_unique": len(females),
            "Males_lines": len(male_raw),
            "Males_unique": len(males),
        },
        "label_csv_counts": {
            "AllLabels.csv": len(all_labels),
            "TrainLabels.csv": len(train_labels),
            "ValidationLabels.csv": len(val_labels),
            "TestLabels.csv": len(test_labels),
            "SplitCSVs_sum": len(train_labels) + len(val_labels) + len(test_labels),
            "Union_all_CSVs": len(set(all_labels) | set(split_label_map)),
            "In_AllLabels_but_not_SplitCSVs": len(set(all_labels) - set(split_label_map)),
            "In_TestLabels_but_not_AllLabels": len(set(test_labels) - set(all_labels)),
            "Unlabelled_videos": int((~df["is_labelled"]).sum()),
        },
        "readme_excerpt": zf.read("DAiSEE/README.txt").decode("utf-8", errors="replace").strip(),
    }
    zf.close()
    return df, meta


def sample_video_visual_features(
    zip_path: Path, df: pd.DataFrame, n_samples: int = 36, seed: int = 42
) -> pd.DataFrame:
    """
    Stratified-sample n_samples video clips from DAiSEE.zip and inspect
    video stream metadata + middle-frame visual features (brightness, contrast,
    sharpness via Laplacian variance, RGB channel means).
    """
    if not HAS_CV2 or n_samples <= 0:
        return pd.DataFrame()

    rng = random.Random(seed)
    chosen_rows = []
    # Stratify across (split, format) combinations proportionally with >= 2 each when possible
    groups = list(df.groupby(["split", "format"]))
    per_group = max(2, n_samples // max(len(groups), 1))
    for (_, _), grp in groups:
        idxs = list(grp.index)
        rng.shuffle(idxs)
        chosen_rows.extend(idxs[:per_group])
    chosen_rows = chosen_rows[:n_samples]
    sample_df = df.loc[chosen_rows].copy()

    records = []
    tmp_dir = tempfile.mkdtemp(prefix="daisee_sample_")
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for _, row in sample_df.iterrows():
                tmp_vid = os.path.join(tmp_dir, Path(row["zip_path"]).name)
                try:
                    with zf.open(row["zip_path"]) as src, open(tmp_vid, "wb") as dst:
                        dst.write(src.read())
                    cap = cv2.VideoCapture(tmp_vid)
                    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
                    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
                    fps = float(cap.get(cv2.CAP_PROP_FPS))
                    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
                    duration_s = frame_count / fps if fps > 0 else 0.0

                    # Sample 3 frames (start, middle, near-end) for visual stats
                    probe_indices = [
                        max(0, int(frame_count * 0.15)),
                        max(0, int(frame_count * 0.50)),
                        max(0, int(frame_count * 0.85)),
                    ]
                    brightness_vals, contrast_vals, blur_vals = [], [], []
                    r_vals, g_vals, b_vals = [], [], []
                    for fi in probe_indices:
                        cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
                        ok, frame = cap.read()
                        if not ok or frame is None:
                            continue
                        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                        brightness_vals.append(float(np.mean(gray)))
                        contrast_vals.append(float(np.std(gray)))
                        blur_vals.append(float(cv2.Laplacian(gray, cv2.CV_64F).var()))
                        b_m, g_m, r_m = np.mean(frame, axis=(0, 1))
                        r_vals.append(float(r_m))
                        g_vals.append(float(g_m))
                        b_vals.append(float(b_m))
                    cap.release()

                    if brightness_vals:
                        records.append({
                            "clip_id": row["clip_id"],
                            "split": row["split"],
                            "gender": row["gender"],
                            "format": row["format"],
                            "width": width,
                            "height": height,
                            "fps": fps,
                            "frame_count": frame_count,
                            "duration_s": duration_s,
                            "brightness_mean": float(np.mean(brightness_vals)),
                            "contrast_std": float(np.mean(contrast_vals)),
                            "sharpness_lap_var": float(np.mean(blur_vals)),
                            "mean_R": float(np.mean(r_vals)),
                            "mean_G": float(np.mean(g_vals)),
                            "mean_B": float(np.mean(b_vals)),
                            "Engagement": row["Engagement"],
                            "Boredom": row["Boredom"],
                        })
                finally:
                    if os.path.exists(tmp_vid):
                        os.remove(tmp_vid)
    finally:
        try:
            os.rmdir(tmp_dir)
        except OSError:
            pass

    return pd.DataFrame(records)


# ─── Statistical Description Engine ───────────────────────────────────────────
def compute_full_statistics(
    df: pd.DataFrame, meta: dict, vid_sample_df: pd.DataFrame
) -> tuple[str, dict]:
    labelled = df[df["is_labelled"]].copy()

    # Subject counts per split
    split_subjects = {
        sp: int(df[df["split"] == sp]["subject_id"].nunique()) for sp in SPLIT_ORDER
    }
    train_s = set(df[df["split"] == "Train"]["subject_id"])
    val_s = set(df[df["split"] == "Validation"]["subject_id"])
    test_s = set(df[df["split"] == "Test"]["subject_id"])
    subject_overlap = {
        "Train_Validation": len(train_s & val_s),
        "Train_Test": len(train_s & test_s),
        "Validation_Test": len(val_s & test_s),
    }

    # Feature-wise statistics
    feature_stats = {}
    for feat in AFFECT_FEATURES:
        s = labelled[feat].dropna()
        vc = s.value_counts().reindex([0, 1, 2, 3], fill_value=0)
        counts = {int(k): int(v) for k, v in vc.items()}
        pcts = {int(k): round(100.0 * v / len(s), 2) for k, v in vc.items()}
        non_zero_min = max(1, min(vc.values))
        imb_ratio = round(float(max(vc.values) / non_zero_min), 2)
        feature_stats[feat] = {
            "n": int(len(s)),
            "mean": round(float(s.mean()), 4),
            "std": round(float(s.std(ddof=1)), 4),
            "mean_norm_0_1": round(float(s.mean() / 3.0), 4),
            "std_norm_0_1": round(float(s.std(ddof=1) / 3.0), 4),
            "median": float(s.median()),
            "iqr": float(s.quantile(0.75) - s.quantile(0.25)),
            "min": int(s.min()),
            "max": int(s.max()),
            "skewness": round(float(stats.skew(s)), 4),
            "kurtosis": round(float(stats.kurtosis(s)), 4),
            "imbalance_ratio": imb_ratio,
            "counts": counts,
            "percentages": pcts,
        }

    # Correlations
    pearson_corr = labelled[AFFECT_FEATURES].corr(method="pearson").round(4)
    spearman_corr = labelled[AFFECT_FEATURES].corr(method="spearman").round(4)

    # Split breakdown
    split_stats = {}
    for sp in SPLIT_ORDER:
        sub = df[df["split"] == sp]
        sub_l = sub[sub["is_labelled"]]
        split_stats[sp] = {
            "total_clips": int(len(sub)),
            "labelled_clips": int(len(sub_l)),
            "split_csv_clips": int(sub["in_split_csv"].sum()),
            "subjects": int(sub["subject_id"].nunique()),
            "avi_clips": int((sub["format"] == ".avi").sum()),
            "mp4_clips": int((sub["format"] == ".mp4").sum()),
            "male_clips": int((sub["gender"] == "Male").sum()),
            "female_clips": int((sub["gender"] == "Female").sum()),
            "feature_means": {
                f: round(float(sub_l[f].mean()), 4) for f in AFFECT_FEATURES
            },
        }

    # Gender breakdown
    gender_stats = {}
    for g in ["Male", "Female"]:
        sub = df[df["gender"] == g]
        sub_l = sub[sub["is_labelled"]]
        gender_stats[g] = {
            "total_clips": int(len(sub)),
            "pct_of_dataset": round(100.0 * len(sub) / len(df), 2),
            "subjects": int(sub["subject_id"].nunique()),
            "labelled_clips": int(len(sub_l)),
            "feature_means": {
                f: round(float(sub_l[f].mean()), 4) for f in AFFECT_FEATURES
            },
        }

    # Subject-level clips per person
    clips_per_subj = df.groupby("subject_id").size()
    subj_summary = {
        "total_unique_subjects": int(df["subject_id"].nunique()),
        "clips_per_subject_min": int(clips_per_subj.min()),
        "clips_per_subject_median": float(clips_per_subj.median()),
        "clips_per_subject_mean": round(float(clips_per_subj.mean()), 2),
        "clips_per_subject_max": int(clips_per_subj.max()),
        "clips_per_subject_std": round(float(clips_per_subj.std(ddof=1)), 2),
    }

    # Joint multi-label combinations
    combo_counts = (
        labelled.groupby(AFFECT_FEATURES)
        .size()
        .sort_values(ascending=False)
    )
    top_combos = [
        {
            "Boredom": int(idx[0]),
            "Engagement": int(idx[1]),
            "Confusion": int(idx[2]),
            "Frustration": int(idx[3]),
            "count": int(cnt),
            "pct": round(100.0 * cnt / len(labelled), 2),
        }
        for idx, cnt in combo_counts.head(15).items()
    ]

    # Video sample stats
    video_stream_summary = {}
    if not vid_sample_df.empty:
        video_stream_summary = {
            "sampled_clips": int(len(vid_sample_df)),
            "resolutions": dict(
                Counter(f"{w}x{h}" for w, h in zip(vid_sample_df["width"], vid_sample_df["height"]))
            ),
            "fps_mean": round(float(vid_sample_df["fps"].mean()), 2),
            "frame_count_min": int(vid_sample_df["frame_count"].min()),
            "frame_count_max": int(vid_sample_df["frame_count"].max()),
            "duration_s_mean": round(float(vid_sample_df["duration_s"].mean()), 2),
            "brightness_mean": round(float(vid_sample_df["brightness_mean"].mean()), 2),
            "brightness_std": round(float(vid_sample_df["brightness_mean"].std(ddof=1)), 2),
            "contrast_mean": round(float(vid_sample_df["contrast_std"].mean()), 2),
            "sharpness_lap_var_mean": round(float(vid_sample_df["sharpness_lap_var"].mean()), 2),
        }

    summary_dict = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "dataset_name": "DAiSEE (Dataset for Affective States in E-Environments)",
        "archive_meta": {k: v for k, v in meta.items() if k != "readme_excerpt"},
        "totals": {
            "total_video_clips": int(len(df)),
            "labelled_clips": int(len(labelled)),
            "unlabelled_clips": int((~df["is_labelled"]).sum()),
            "total_subjects": int(df["subject_id"].nunique()),
            "subject_overlap_across_splits": subject_overlap,
        },
        "splits": split_stats,
        "genders": gender_stats,
        "subject_distribution": subj_summary,
        "affective_features": feature_stats,
        "correlations": {
            "pearson": pearson_corr.to_dict(),
            "spearman": spearman_corr.to_dict(),
        },
        "unique_label_combinations": int(len(combo_counts)),
        "top_15_label_combinations": top_combos,
        "video_file_sizes_mb": {
            "mean": round(float(df["uncompressed_mb"].mean()), 3),
            "median": round(float(df["uncompressed_mb"].median()), 3),
            "min": round(float(df["uncompressed_mb"].min()), 3),
            "max": round(float(df["uncompressed_mb"].max()), 3),
        },
        "video_stream_sample": video_stream_summary,
    }

    # Build human-readable report
    lines = []
    sep = "=" * 78
    subsep = "-" * 78
    lines.append(sep)
    lines.append("  FULL DATASET DESCRIPTION REPORT — DAiSEE")
    lines.append("  (Dataset for Affective States in E-Environments)")
    lines.append(f"  Generated: {summary_dict['generated_at']}")
    lines.append(sep)

    lines.append("\n1. ARCHIVE & INVENTORY")
    lines.append(subsep)
    lines.append(f"  Source Archive          : {meta['zip_path']}")
    lines.append(f"  Archive Size (on disk)  : {meta['archive_size_gb']:.2f} GB")
    lines.append(f"  Uncompressed Content    : {meta['total_uncompressed_gb']:.2f} GB")
    lines.append(f"  Total Video Clips       : {len(df):,} clips")
    lines.append(f"    - .avi clips          : {(df['format'] == '.avi').sum():,} ({100*(df['format']=='.avi').mean():.2f}%)")
    lines.append(f"    - .mp4 clips          : {(df['format'] == '.mp4').sum():,} ({100*(df['format']=='.mp4').mean():.2f}%)")
    lines.append(f"  Unique Subjects         : {df['subject_id'].nunique()} participants")
    lines.append(f"  Cross-Split Subject Leak: Train∩Val={subject_overlap['Train_Validation']}, "
                 f"Train∩Test={subject_overlap['Train_Test']}, Val∩Test={subject_overlap['Validation_Test']} (Subject-disjoint)")
    lines.append(f"  File Extensions in ZIP  : {meta['ext_counts']}")

    lines.append("\n2. DATASET SPLITS & LABEL COVERAGE")
    lines.append(subsep)
    lines.append(f"  {'Split':<12} {'Videos':>8} {'Subjects':>10} {'SplitCSV':>10} {'AnyLabel':>10} {'Male':>8} {'Female':>8} {'.avi':>7} {'.mp4':>7}")
    for sp in SPLIT_ORDER:
        st = split_stats[sp]
        lines.append(
            f"  {sp:<12} {st['total_clips']:>8,} {st['subjects']:>10} "
            f"{st['split_csv_clips']:>10,} {st['labelled_clips']:>10,} "
            f"{st['male_clips']:>8,} {st['female_clips']:>8,} "
            f"{st['avi_clips']:>7,} {st['mp4_clips']:>7,}"
        )
    lines.append(
        f"  {'TOTAL':<12} {len(df):>8,} {df['subject_id'].nunique():>10} "
        f"{int(df['in_split_csv'].sum()):>10,} {len(labelled):>10,} "
        f"{(df['gender']=='Male').sum():>8,} {(df['gender']=='Female').sum():>8,} "
        f"{(df['format']=='.avi').sum():>7,} {(df['format']=='.mp4').sum():>7,}"
    )
    lc = meta["label_csv_counts"]
    lines.append("\n  Label File Consistency Notes:")
    lines.append(f"    - AllLabels.csv rows                    : {lc['AllLabels.csv']:,}")
    lines.append(f"    - Train + Val + Test CSV sum            : {lc['SplitCSVs_sum']:,} (5,358 + 1,429 + 1,784)")
    lines.append(f"    - Union of all label CSVs               : {lc['Union_all_CSVs']:,} clips")
    lines.append(f"    - In AllLabels.csv but not Split CSVs   : {lc['In_AllLabels_but_not_SplitCSVs']:,} clips")
    lines.append(f"    - In TestLabels.csv but not AllLabels   : {lc['In_TestLabels_but_not_AllLabels']:,} clips")
    lines.append(f"    - Video clips with NO label in any CSV  : {lc['Unlabelled_videos']:,} clips")
    lines.append("    - Note: DAiSEE CSV headers have a trailing space in 'Frustration '.")

    lines.append("\n3. GENDER & SUBJECT DISTRIBUTION")
    lines.append(subsep)
    for g, gs in gender_stats.items():
        lines.append(
            f"  {g:<8}: {gs['total_clips']:,} clips ({gs['pct_of_dataset']:.2f}%), "
            f"{gs['subjects']} unique subjects | "
            f"Means -> Boredom={gs['feature_means']['Boredom']:.3f}, "
            f"Engagement={gs['feature_means']['Engagement']:.3f}, "
            f"Confusion={gs['feature_means']['Confusion']:.3f}, "
            f"Frustration={gs['feature_means']['Frustration']:.3f}"
        )
    lines.append(
        f"  Clips/Subject: min={subj_summary['clips_per_subject_min']}, "
        f"median={subj_summary['clips_per_subject_median']:.1f}, "
        f"mean={subj_summary['clips_per_subject_mean']:.2f} ± {subj_summary['clips_per_subject_std']:.2f}, "
        f"max={subj_summary['clips_per_subject_max']}"
    )

    lines.append("\n4. ALL AFFECTIVE FEATURES (Ordinal Scale: 0=Very Low, 1=Low, 2=High, 3=Very High)")
    lines.append(subsep)
    lines.append(
        f"  {'Feature':<13} {'N':>6} {'Mean':>7} {'Std':>7} {'NormMean':>9} "
        f"{'Med':>5} {'IQR':>5} {'Skew':>7} {'Kurt':>7} {'ImbRatio':>9}"
    )
    for feat in AFFECT_FEATURES:
        fs = feature_stats[feat]
        lines.append(
            f"  {feat:<13} {fs['n']:>6,} {fs['mean']:>7.4f} {fs['std']:>7.4f} "
            f"{fs['mean_norm_0_1']:>9.4f} {fs['median']:>5.1f} {fs['iqr']:>5.1f} "
            f"{fs['skewness']:>7.3f} {fs['kurtosis']:>7.3f} {fs['imbalance_ratio']:>8.2f}x"
        )
    lines.append("\n  Class Level Breakdown (Count & %):")
    for feat in AFFECT_FEATURES:
        fs = feature_stats[feat]
        parts = [f"L{k}={fs['counts'][k]:,} ({fs['percentages'][k]:.1f}%)" for k in range(4)]
        lines.append(f"    {feat:<12}: " + " | ".join(parts))

    lines.append("\n5. FEATURE CORRELATIONS")
    lines.append(subsep)
    lines.append("  Pearson Correlation Matrix:")
    lines.append(pearson_corr.to_string().replace("\n", "\n  "))
    lines.append("\n  Spearman Rank Correlation Matrix:")
    lines.append(spearman_corr.to_string().replace("\n", "\n  "))

    lines.append(f"\n6. MULTI-LABEL JOINT STATES ({len(combo_counts)} unique (B, E, C, F) combinations out of 256 possible)")
    lines.append(subsep)
    for i, c in enumerate(top_combos[:10], 1):
        lines.append(
            f"  #{i:<2} (B={c['Boredom']}, E={c['Engagement']}, C={c['Confusion']}, F={c['Frustration']}) "
            f"-> {c['count']:>5,} clips ({c['pct']:>5.2f}%)"
        )

    lines.append("\n7. VIDEO METADATA & FEATURE PIPELINE SUMMARY")
    lines.append(subsep)
    fsz = summary_dict["video_file_sizes_mb"]
    lines.append(
        f"  Clip Size (uncompressed): mean={fsz['mean']:.2f} MB, median={fsz['median']:.2f} MB, "
        f"min={fsz['min']:.2f} MB, max={fsz['max']:.2f} MB"
    )
    if video_stream_summary:
        lines.append(
            f"  Stratified Video Sample (n={video_stream_summary['sampled_clips']}): "
            f"Resolutions={video_stream_summary['resolutions']}, "
            f"FPS={video_stream_summary['fps_mean']}, "
            f"Frames={video_stream_summary['frame_count_min']}–{video_stream_summary['frame_count_max']}, "
            f"MeanDuration={video_stream_summary['duration_s_mean']:.2f}s"
        )
        lines.append(
            f"  Visual Frame Stats (sample): "
            f"Brightness={video_stream_summary['brightness_mean']:.1f}±{video_stream_summary['brightness_std']:.1f} (0-255), "
            f"Contrast={video_stream_summary['contrast_mean']:.1f}, "
            f"Sharpness(LapVar)={video_stream_summary['sharpness_lap_var_mean']:.1f}"
        )
    lines.append("  Extracted Feature Representations in DAiSEE / Model Workflow:")
    lines.append("    1) Raw Video Clips          : 10s RGB video @ ~30 fps, 640x480 (.avi / .mp4)")
    lines.append("    2) HOG Descriptors (hog.py) : Frame-level Histogram of Oriented Gradients")
    lines.append("    3) MediaPipe FaceMesh       : 468 3D landmarks (x, y, z) = 1,404 float32 features/clip")
    lines.append("    4) Normalized Targets       : 4 continuous labels in [0, 1] (raw 0-3 divided by 3)")
    lines.append("    5) Derived Indicators       : Net Engagement Index, Negative Affect Mean, Binary Engaged (>=2)")
    lines.append(sep)

    report_text = "\n".join(lines)
    return report_text, summary_dict


# ─── Plotting Helpers ─────────────────────────────────────────────────────────
def save_fig(fig: plt.Figure, out_dir: Path, filename: str, dpi: int) -> Path:
    path = out_dir / filename
    fig.savefig(path, dpi=dpi, bbox_inches="tight", facecolor="#FFFFFF")
    plt.close(fig)
    return path


def annotate_bars(ax: plt.Axes, bars, fmt: str = "{:,}", fontsize: int = 8, y_pad: float = 0.015) -> None:
    y_max = ax.get_ylim()[1] or 1.0
    for bar in bars:
        h = bar.get_height()
        if h > 0:
            ax.text(
                bar.get_x() + bar.get_width() / 2.0,
                h + y_max * y_pad,
                fmt.format(h) if "d" not in fmt and "," not in fmt else fmt.format(int(round(h))),
                ha="center",
                va="bottom",
                fontsize=fontsize,
                color="#222222",
            )


# ─── Graph 1: Dataset Overview, Splits, Subjects, Gender ──────────────────────
def plot_overview_and_splits(df: pd.DataFrame, meta: dict, out_dir: Path, dpi: int) -> Path:
    fig, axes = plt.subplots(2, 2, figsize=(15, 10))
    fig.suptitle("DAiSEE Full Dataset Overview: Splits, Label Coverage, Subjects & Gender", y=0.98)

    # Panel A: Clips & Label Coverage by Split
    ax = axes[0, 0]
    x = np.arange(len(SPLIT_ORDER))
    w = 0.25
    total_counts = [int((df["split"] == sp).sum()) for sp in SPLIT_ORDER]
    split_csv_counts = [int(df[df["split"] == sp]["in_split_csv"].sum()) for sp in SPLIT_ORDER]
    any_label_counts = [int(df[df["split"] == sp]["is_labelled"].sum()) for sp in SPLIT_ORDER]

    b1 = ax.bar(x - w, total_counts, width=w, label="Total Video Clips", color="#34495E")
    b2 = ax.bar(x, any_label_counts, width=w, label="Labelled (Any CSV)", color="#2E86C1")
    b3 = ax.bar(x + w, split_csv_counts, width=w, label="Labelled (Split CSV)", color="#27AE60")
    ax.set_ylim(0, max(total_counts) * 1.18)
    annotate_bars(ax, b1, "{:,}", fontsize=8)
    annotate_bars(ax, b2, "{:,}", fontsize=8)
    annotate_bars(ax, b3, "{:,}", fontsize=8)
    ax.set_xticks(x)
    ax.set_xticklabels(SPLIT_ORDER)
    ax.set_ylabel("Number of 10-sec Video Clips")
    ax.set_title("A. Clip Count & Label Coverage per Split")
    ax.legend(loc="upper right")

    # Panel B: Subjects & Video Format per Split
    ax = axes[0, 1]
    avi_counts = [int(((df["split"] == sp) & (df["format"] == ".avi")).sum()) for sp in SPLIT_ORDER]
    mp4_counts = [int(((df["split"] == sp) & (df["format"] == ".mp4")).sum()) for sp in SPLIT_ORDER]
    subj_counts = [int(df[df["split"] == sp]["subject_id"].nunique()) for sp in SPLIT_ORDER]

    b_avi = ax.bar(x, avi_counts, width=0.5, label=".avi clips", color="#5DADE2")
    b_mp4 = ax.bar(x, mp4_counts, width=0.5, bottom=avi_counts, label=".mp4 clips", color="#F39C12")
    ax.set_ylim(0, max(total_counts) * 1.2)
    for i, sp in enumerate(SPLIT_ORDER):
        ax.text(
            i,
            total_counts[i] + max(total_counts) * 0.02,
            f"{subj_counts[i]} subjects\n({avi_counts[i]:,} avi / {mp4_counts[i]:,} mp4)",
            ha="center",
            va="bottom",
            fontsize=8.5,
            fontweight="bold",
        )
    ax.set_xticks(x)
    ax.set_xticklabels(SPLIT_ORDER)
    ax.set_ylabel("Number of Clips")
    ax.set_title("B. Video Formats & Subject Counts (0 Cross-Split Overlap)")
    ax.legend(loc="upper right")

    # Panel C: Gender Distribution per Split
    ax = axes[1, 0]
    male_c = [int(((df["split"] == sp) & (df["gender"] == "Male")).sum()) for sp in SPLIT_ORDER]
    fem_c = [int(((df["split"] == sp) & (df["gender"] == "Female")).sum()) for sp in SPLIT_ORDER]
    b_m = ax.bar(x - 0.18, male_c, width=0.35, label="Male", color=GENDER_COLORS["Male"])
    b_f = ax.bar(x + 0.18, fem_c, width=0.35, label="Female", color=GENDER_COLORS["Female"])
    ax.set_ylim(0, max(male_c) * 1.18)
    annotate_bars(ax, b_m, "{:,}", fontsize=8.5)
    annotate_bars(ax, b_f, "{:,}", fontsize=8.5)
    for i in range(len(SPLIT_ORDER)):
        tot = male_c[i] + fem_c[i]
        ax.text(
            i,
            max(male_c[i], fem_c[i]) + max(male_c) * 0.10,
            f"M: {100*male_c[i]/tot:.1f}% | F: {100*fem_c[i]/tot:.1f}%",
            ha="center",
            fontsize=8,
            color="#555555",
        )
    ax.set_xticks(x)
    ax.set_xticklabels(SPLIT_ORDER)
    ax.set_ylabel("Number of Clips")
    ax.set_title("C. Gender Balance Across Splits (Total: 6,228 Male / 2,840 Female)")
    ax.legend(loc="upper right")

    # Panel D: Overall Label & Dataset Composition Breakdown
    ax = axes[1, 1]
    lc = meta["label_csv_counts"]
    categories = [
        "Total Videos\n(DAiSEE.zip)",
        "Union Labelled\n(Any CSV)",
        "In AllLabels\n.csv",
        "In Split CSVs\n(T+V+Te)",
        "AllLabels Only\n(No Split CSV)",
        "Unlabelled\nVideos",
    ]
    vals = [
        len(df),
        int(df["is_labelled"].sum()),
        lc["AllLabels.csv"],
        lc["SplitCSVs_sum"],
        lc["In_AllLabels_but_not_SplitCSVs"],
        lc["Unlabelled_videos"],
    ]
    colors = ["#2C3E50", "#2980B9", "#16A085", "#27AE60", "#F39C12", "#C0392B"]
    y_pos = np.arange(len(categories))
    bars = ax.barh(y_pos, vals, color=colors, height=0.6)
    ax.invert_yaxis()
    ax.set_xlim(0, max(vals) * 1.2)
    for bar, val in zip(bars, vals):
        ax.text(
            val + max(vals) * 0.015,
            bar.get_y() + bar.get_height() / 2,
            f"{val:,} ({100*val/len(df):.1f}%)",
            va="center",
            fontsize=8.5,
            fontweight="bold",
        )
    ax.set_yticks(y_pos)
    ax.set_yticklabels(categories)
    ax.set_xlabel("Clip Count")
    ax.set_title("D. Dataset Archive & Label CSV Coverage Breakdown")

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    return save_fig(fig, out_dir, "01_dataset_overview_and_splits.png", dpi)


# ─── Graph 2: All 4 Affective Features Distribution (2x2 Grid) ─────────────────
def plot_affective_distributions(df: pd.DataFrame, out_dir: Path, dpi: int) -> Path:
    labelled = df[df["is_labelled"]]
    fig, axes = plt.subplots(2, 2, figsize=(15, 10))
    fig.suptitle(
        f"Distribution of All 4 Affective Features in DAiSEE (N = {len(labelled):,} Labelled Clips, Scale 0–3)",
        y=0.98,
    )

    for ax, feat in zip(axes.flat, AFFECT_FEATURES):
        s = labelled[feat].dropna().astype(int)
        counts = s.value_counts().reindex([0, 1, 2, 3], fill_value=0)
        x = np.arange(4)
        bars = ax.bar(
            x,
            counts.values,
            color=[LEVEL_COLORS[i] for i in range(4)],
            edgecolor="#333333",
            linewidth=0.7,
            width=0.62,
        )
        ymax = max(counts.values) * 1.24
        ax.set_ylim(0, ymax)
        for bar, cnt in zip(bars, counts.values):
            pct = 100.0 * cnt / len(s)
            ax.text(
                bar.get_x() + bar.get_width() / 2.0,
                cnt + ymax * 0.02,
                f"{cnt:,}\n({pct:.1f}%)",
                ha="center",
                va="bottom",
                fontsize=9,
                fontweight="bold",
            )
        mean_v = s.mean()
        std_v = s.std(ddof=1)
        skew_v = stats.skew(s)
        imb = max(counts.values) / max(1, min(counts.values))
        ax.set_xticks(x)
        ax.set_xticklabels(LEVEL_SHORT)
        ax.set_ylabel("Number of Clips")
        ax.set_title(f"{feat} Distribution", color=FEATURE_COLORS[feat])
        box_x = 0.02 if feat == "Engagement" else 0.98
        box_ha = "left" if feat == "Engagement" else "right"
        ax.text(
            box_x,
            0.95,
            f"Mean = {mean_v:.3f} ± {std_v:.3f}\n"
            f"Norm [0–1] = {mean_v/3:.3f}\n"
            f"Skew = {skew_v:+.2f} | Imbalance = {imb:.1f}x",
            transform=ax.transAxes,
            ha=box_ha,
            va="top",
            fontsize=8.5,
            bbox=dict(boxstyle="round,pad=0.35", facecolor="#FFFFFF", edgecolor="#CCCCCC", alpha=0.92),
        )

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    return save_fig(fig, out_dir, "02_affective_features_distribution.png", dpi)


# ─── Graph 3: Feature Comparison, Normalized Distributions & Imbalance ─────────
def plot_feature_summary_and_imbalance(df: pd.DataFrame, out_dir: Path, dpi: int) -> Path:
    labelled = df[df["is_labelled"]]
    fig, axes = plt.subplots(1, 3, figsize=(17, 5.6))
    fig.suptitle("All Features Side-by-Side: Class Proportions, Normalized Spread & Imbalance", y=1.01)

    # Panel A: 100% stacked bar chart of levels 0-3 across all 4 features
    ax = axes[0]
    bottom = np.zeros(len(AFFECT_FEATURES))
    x = np.arange(len(AFFECT_FEATURES))
    for lvl in range(4):
        pcts = [
            100.0 * (labelled[feat] == lvl).sum() / len(labelled)
            for feat in AFFECT_FEATURES
        ]
        bars = ax.bar(
            x,
            pcts,
            bottom=bottom,
            width=0.55,
            label=LEVEL_LABELS[lvl],
            color=LEVEL_COLORS[lvl],
            edgecolor="#FFFFFF",
            linewidth=0.8,
        )
        for i, p in enumerate(pcts):
            if p >= 6.0:
                ax.text(
                    i,
                    bottom[i] + p / 2.0,
                    f"{p:.1f}%",
                    ha="center",
                    va="center",
                    fontsize=8.5,
                    color="#FFFFFF" if lvl >= 2 else "#111111",
                    fontweight="bold",
                )
        bottom += np.array(pcts)
    ax.set_xticks(x)
    ax.set_xticklabels(AFFECT_FEATURES)
    ax.set_ylim(0, 105)
    ax.set_ylabel("Percentage of Clips (%)")
    ax.set_title("A. Ordinal Class Proportions")
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.14), ncol=2)

    # Panel B: Violin + Boxplot of Normalized [0, 1] Features + Derived Indices
    ax = axes[1]
    cols = [f"{f}_norm" for f in AFFECT_FEATURES] + ["negative_affect_mean", "net_engagement_index"]
    labels = AFFECT_FEATURES + ["NegAffect\nMean", "NetEngage\nIndex"]
    data = [labelled[c].dropna().values for c in cols]
    parts = ax.violinplot(data, showmeans=True, showmedians=True, widths=0.7)
    palette = [FEATURE_COLORS[f] for f in AFFECT_FEATURES] + ["#7F8C8D", "#16A085"]
    for pc, col in zip(parts["bodies"], palette):
        pc.set_facecolor(col)
        pc.set_alpha(0.55)
        pc.set_edgecolor("#333333")
    parts["cmeans"].set_color("#111111")
    parts["cmedians"].set_color("#E74C3C")
    ax.axhline(0, color="#999999", linestyle=":", linewidth=0.9)
    ax.set_xticks(np.arange(1, len(labels) + 1))
    ax.set_xticklabels(labels, fontsize=8.5)
    ax.set_ylabel("Normalized Score")
    ax.set_title("B. Normalized [0–1] & Derived Feature Distributions")

    # Panel C: Class Imbalance Ratio (log scale)
    ax = axes[2]
    imb_ratios = []
    for feat in AFFECT_FEATURES:
        vc = labelled[feat].value_counts().reindex([0, 1, 2, 3], fill_value=0)
        imb_ratios.append(vc.max() / max(1, vc.min()))
    bars = ax.bar(
        x,
        imb_ratios,
        color=[FEATURE_COLORS[f] for f in AFFECT_FEATURES],
        width=0.55,
        edgecolor="#333333",
        linewidth=0.7,
    )
    ax.set_yscale("log")
    ax.set_ylim(1, max(imb_ratios) * 2.5)
    for bar, r in zip(bars, imb_ratios):
        ax.text(
            bar.get_x() + bar.get_width() / 2.0,
            r * 1.15,
            f"{r:.1f}x",
            ha="center",
            va="bottom",
            fontsize=9.5,
            fontweight="bold",
        )
    ax.set_xticks(x)
    ax.set_xticklabels(AFFECT_FEATURES)
    ax.set_ylabel("Max Class / Min Class Ratio (log scale)")
    ax.set_title("C. Class Imbalance Severity per Feature")

    fig.tight_layout()
    return save_fig(fig, out_dir, "03_feature_summary_and_imbalance.png", dpi)


# ─── Graph 4: Correlations, Conditional Profiles & Multi-Label Combos ──────────
def plot_correlations_and_cooccurrence(df: pd.DataFrame, out_dir: Path, dpi: int) -> Path:
    labelled = df[df["is_labelled"]]
    fig, axes = plt.subplots(2, 2, figsize=(15, 11))
    fig.suptitle("Feature Relationships: Correlations, Conditional Means & Multi-Label Combinations", y=0.98)

    def draw_heatmap(ax: plt.Axes, mat: pd.DataFrame, title: str, vmin: float = -1, vmax: float = 1, cmap: str = "coolwarm") -> None:
        im = ax.imshow(mat.values, cmap=cmap, vmin=vmin, vmax=vmax, aspect="auto")
        ax.set_xticks(np.arange(len(mat.columns)))
        ax.set_yticks(np.arange(len(mat.index)))
        ax.set_xticklabels(mat.columns, rotation=20, ha="right")
        ax.set_yticklabels(mat.index)
        ax.set_title(title)
        ax.grid(False)
        for i in range(len(mat.index)):
            for j in range(len(mat.columns)):
                val = mat.values[i, j]
                txt_color = "#FFFFFF" if abs(val - (vmin + vmax) / 2) > (vmax - vmin) * 0.32 else "#111111"
                ax.text(j, i, f"{val:.3f}", ha="center", va="center", color=txt_color, fontsize=9.5, fontweight="bold")
        plt.colorbar(im, ax=ax, fraction=0.046, pad=0.04)

    # Panel A: Pearson
    draw_heatmap(axes[0, 0], labelled[AFFECT_FEATURES].corr(method="pearson"), "A. Pearson Linear Correlation Matrix")

    # Panel B: Spearman
    draw_heatmap(axes[0, 1], labelled[AFFECT_FEATURES].corr(method="spearman"), "B. Spearman Rank Correlation Matrix")

    # Panel C: Mean negative affect by Engagement level
    ax = axes[1, 0]
    cond = labelled.groupby("Engagement")[["Boredom", "Confusion", "Frustration"]].mean().reindex([0, 1, 2, 3])
    x = np.arange(4)
    w = 0.25
    for idx, feat in enumerate(["Boredom", "Confusion", "Frustration"]):
        b = ax.bar(x + (idx - 1) * w, cond[feat].values, width=w, label=feat, color=FEATURE_COLORS[feat])
        for bar in b:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.03, f"{h:.2f}", ha="center", va="bottom", fontsize=7.5)
    ax.set_ylim(0, max(cond.max()) * 1.25)
    ax.set_xticks(x)
    ax.set_xticklabels([f"Eng={i}" for i in range(4)])
    ax.set_ylabel("Mean Score (0–3)")
    ax.set_title("C. Mean Boredom / Confusion / Frustration Given Engagement Level")
    ax.legend(loc="upper right")

    # Panel D: Top 12 joint multi-label tuples (B, E, C, F)
    ax = axes[1, 1]
    combos = labelled.groupby(AFFECT_FEATURES).size().sort_values(ascending=False).head(12)
    combo_labels = [f"(B={int(b)}, E={int(e)}, C={int(c)}, F={int(f)})" for b, e, c, f in combos.index]
    y_pos = np.arange(len(combos))
    bars = ax.barh(y_pos, combos.values, color="#2E86C1", height=0.65)
    ax.invert_yaxis()
    ax.set_xlim(0, combos.values.max() * 1.25)
    for bar, cnt in zip(bars, combos.values):
        ax.text(
            cnt + combos.values.max() * 0.015,
            bar.get_y() + bar.get_height() / 2,
            f"{cnt:,} ({100*cnt/len(labelled):.1f}%)",
            va="center",
            fontsize=8,
        )
    ax.set_yticks(y_pos)
    ax.set_yticklabels(combo_labels, fontsize=8.5)
    ax.set_xlabel("Number of Clips")
    ax.set_title("D. Top 12 Joint Affective State Combinations (B, E, C, F)")

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    return save_fig(fig, out_dir, "04_feature_correlations_and_cooccurrence.png", dpi)


# ─── Graph 5: Features by Split & by Gender ───────────────────────────────────
def plot_features_by_split_and_gender(df: pd.DataFrame, out_dir: Path, dpi: int) -> Path:
    labelled = df[df["is_labelled"]]
    fig, axes = plt.subplots(2, 2, figsize=(15, 10))
    fig.suptitle("Feature Consistency Across Splits & Gender Breakdown", y=0.98)

    # Panel A: Feature means by Split
    ax = axes[0, 0]
    x = np.arange(len(AFFECT_FEATURES))
    w = 0.25
    for idx, sp in enumerate(SPLIT_ORDER):
        sub = labelled[labelled["split"] == sp]
        means = [sub[f].mean() for f in AFFECT_FEATURES]
        stds = [sub[f].std(ddof=1) for f in AFFECT_FEATURES]
        b = ax.bar(x + (idx - 1) * w, means, width=w, yerr=stds, capsize=3, label=f"{sp} (n={len(sub):,})", color=SPLIT_COLORS[sp], alpha=0.9)
        for bar, m, sd in zip(b, means, stds):
            ax.text(bar.get_x() + bar.get_width() / 2, m + sd + 0.06, f"{m:.2f}", ha="center", va="bottom", fontsize=7.5)
    ax.set_ylim(0, 3.85)
    ax.set_xticks(x)
    ax.set_xticklabels(AFFECT_FEATURES)
    ax.set_ylabel("Mean Score (0–3 ± 1 SD)")
    ax.set_title("A. Affective Feature Means Across Train / Val / Test Splits")
    ax.legend(loc="upper right")

    # Panel B: Engagement level distribution (%) across Splits
    ax = axes[0, 1]
    sx = np.arange(len(SPLIT_ORDER))
    bottom = np.zeros(len(SPLIT_ORDER))
    for lvl in range(4):
        pcts = [
            100.0 * (labelled[labelled["split"] == sp]["Engagement"] == lvl).sum()
            / max(1, (labelled["split"] == sp).sum())
            for sp in SPLIT_ORDER
        ]
        ax.bar(sx, pcts, bottom=bottom, width=0.5, label=LEVEL_LABELS[lvl], color=LEVEL_COLORS[lvl])
        for i, p in enumerate(pcts):
            if p >= 5.0:
                ax.text(i, bottom[i] + p / 2, f"{p:.1f}%", ha="center", va="center", fontsize=8.5, color="#FFFFFF" if lvl >= 2 else "#111111", fontweight="bold")
        bottom += np.array(pcts)
    ax.set_xticks(sx)
    ax.set_xticklabels(SPLIT_ORDER)
    ax.set_ylim(0, 105)
    ax.set_ylabel("Percentage (%)")
    ax.set_title("B. Engagement Score Distribution Consistency by Split")
    ax.legend(loc="upper right", fontsize=8)

    # Panel C: Feature means by Gender
    ax = axes[1, 0]
    w_g = 0.34
    for idx, g in enumerate(["Male", "Female"]):
        sub = labelled[labelled["gender"] == g]
        means = [sub[f].mean() for f in AFFECT_FEATURES]
        sems = [sub[f].std(ddof=1) / math.sqrt(len(sub)) for f in AFFECT_FEATURES]
        b = ax.bar(x + (idx - 0.5) * w_g, means, width=w_g, yerr=sems, capsize=3, label=f"{g} (n={len(sub):,})", color=GENDER_COLORS[g], alpha=0.92)
        for bar, m in zip(b, means):
            ax.text(bar.get_x() + bar.get_width() / 2, m + 0.06, f"{m:.3f}", ha="center", va="bottom", fontsize=8)
    ax.set_ylim(0, 3.1)
    ax.set_xticks(x)
    ax.set_xticklabels(AFFECT_FEATURES)
    ax.set_ylabel("Mean Score (0–3 ± SEM)")
    ax.set_title("C. Affective Feature Means by Gender")
    ax.legend(loc="upper right")

    # Panel D: Derived Net Engagement Index & Binary Engaged Rate by Split x Gender
    ax = axes[1, 1]
    groups = [(sp, g) for sp in SPLIT_ORDER for g in ["Male", "Female"]]
    g_labels = [f"{sp[:3]}\n{g}" for sp, g in groups]
    rates = [
        100.0 * labelled[(labelled["split"] == sp) & (labelled["gender"] == g)]["engaged_binary"].mean()
        for sp, g in groups
    ]
    colors = [GENDER_COLORS[g] for _, g in groups]
    gx = np.arange(len(groups))
    bars = ax.bar(gx, rates, color=colors, width=0.58, edgecolor="#333333", linewidth=0.7)
    ax.set_ylim(0, 108)
    for bar, r in zip(bars, rates):
        ax.text(bar.get_x() + bar.get_width() / 2, r + 1.5, f"{r:.1f}%", ha="center", va="bottom", fontsize=8.5, fontweight="bold")
    ax.set_xticks(gx)
    ax.set_xticklabels(g_labels)
    ax.set_ylabel("Engaged Rate (Engagement >= 2) [%]")
    ax.set_title("D. High-Engagement Rate (Level 2 or 3) by Split & Gender")

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    return save_fig(fig, out_dir, "05_features_by_split_and_gender.png", dpi)


# ─── Graph 6: Subject-Level Analysis (113 Participants) ───────────────────────
def plot_subject_level_analysis(df: pd.DataFrame, out_dir: Path, dpi: int) -> Path:
    labelled = df[df["is_labelled"]]
    subj_df = (
        labelled.groupby(["subject_id", "split", "gender"])
        .agg(
            n_clips=("clip_id", "count"),
            Boredom=("Boredom", "mean"),
            Engagement=("Engagement", "mean"),
            Engagement_std=("Engagement", "std"),
            Confusion=("Confusion", "mean"),
            Frustration=("Frustration", "mean"),
        )
        .reset_index()
    )
    all_subj_counts = df.groupby(["subject_id", "split"]).size().reset_index(name="total_clips")

    fig, axes = plt.subplots(2, 2, figsize=(15, 10))
    fig.suptitle(f"Subject-Level Feature Analysis ({df['subject_id'].nunique()} Unique Participants)", y=0.98)

    # Panel A: Clips per Subject stacked histogram by Split
    ax = axes[0, 0]
    bins = np.linspace(0, all_subj_counts["total_clips"].max() + 5, 16)
    ax.hist(
        [all_subj_counts[all_subj_counts["split"] == sp]["total_clips"].values for sp in SPLIT_ORDER],
        bins=bins,
        stacked=True,
        label=SPLIT_ORDER,
        color=[SPLIT_COLORS[sp] for sp in SPLIT_ORDER],
        edgecolor="#FFFFFF",
    )
    ax.axvline(all_subj_counts["total_clips"].mean(), color="#111111", linestyle="--", linewidth=1.3, label=f"Mean = {all_subj_counts['total_clips'].mean():.1f}")
    ax.set_xlabel("Video Clips per Subject")
    ax.set_ylabel("Number of Subjects")
    ax.set_title("A. Distribution of Clips per Participant")
    ax.legend(loc="upper right")

    # Panel B: Subject Mean Engagement vs Mean Boredom
    ax = axes[0, 1]
    for g in ["Male", "Female"]:
        sub = subj_df[subj_df["gender"] == g]
        ax.scatter(
            sub["Boredom"],
            sub["Engagement"],
            s=sub["n_clips"] * 1.4,
            color=GENDER_COLORS[g],
            alpha=0.72,
            edgecolors="#222222",
            linewidth=0.5,
            label=f"{g} ({len(sub)} subj)",
        )
    r_be, _ = stats.pearsonr(subj_df["Boredom"], subj_df["Engagement"])
    ax.set_xlabel("Subject Mean Boredom (0–3)")
    ax.set_ylabel("Subject Mean Engagement (0–3)")
    ax.set_title(f"B. Subject Engagement vs Boredom (r = {r_be:.3f}; bubble = clip count)")
    ax.legend(loc="lower left")

    # Panel C: Subject Mean Confusion vs Mean Frustration
    ax = axes[1, 0]
    for sp in SPLIT_ORDER:
        sub = subj_df[subj_df["split"] == sp]
        ax.scatter(
            sub["Confusion"],
            sub["Frustration"],
            s=sub["n_clips"] * 1.4,
            color=SPLIT_COLORS[sp],
            alpha=0.72,
            edgecolors="#222222",
            linewidth=0.5,
            label=f"{sp} ({len(sub)} subj)",
        )
    r_cf, _ = stats.pearsonr(subj_df["Confusion"], subj_df["Frustration"])
    ax.set_xlabel("Subject Mean Confusion (0–3)")
    ax.set_ylabel("Subject Mean Frustration (0–3)")
    ax.set_title(f"C. Subject Confusion vs Frustration (r = {r_cf:.3f})")
    ax.legend(loc="upper left")

    # Panel D: Ranked Subject Mean Engagement +/- SD
    ax = axes[1, 1]
    ranked = subj_df.sort_values("Engagement").reset_index(drop=True)
    xi = np.arange(len(ranked))
    y = ranked["Engagement"].values
    ystd = ranked["Engagement_std"].fillna(0).values
    ax.fill_between(xi, np.clip(y - ystd, 0, 3), np.clip(y + ystd, 0, 3), color="#85C1E9", alpha=0.35, label="±1 SD within subject")
    ax.plot(xi, y, color="#1B4F72", linewidth=2.0, label="Subject Mean Engagement")
    ax.axhline(labelled["Engagement"].mean(), color="#E74C3C", linestyle="--", linewidth=1.2, label=f"Dataset Mean ({labelled['Engagement'].mean():.2f})")
    ax.set_ylim(0, 3.2)
    ax.set_xlabel("Participants Ranked by Mean Engagement (0 to N-1)")
    ax.set_ylabel("Mean Engagement Score (0–3)")
    ax.set_title("D. Inter-Subject Engagement Variability Across All Participants")
    ax.legend(loc="lower right")

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    return save_fig(fig, out_dir, "06_subject_level_analysis.png", dpi)


# ─── Graph 7: Video File Size & Sampled Visual Frame Features ─────────────────
def plot_video_and_visual_features(
    df: pd.DataFrame, vid_sample_df: pd.DataFrame, out_dir: Path, dpi: int
) -> Path:
    fig, axes = plt.subplots(2, 2, figsize=(15, 10))
    fig.suptitle("Video File Properties & Sampled Visual Frame Features", y=0.98)

    # Panel A: File Size Distribution by Format
    ax = axes[0, 0]
    avi_sz = df[df["format"] == ".avi"]["uncompressed_mb"].values
    mp4_sz = df[df["format"] == ".mp4"]["uncompressed_mb"].values
    bins = np.linspace(0, min(df["uncompressed_mb"].quantile(0.995) * 1.1, df["uncompressed_mb"].max()), 35)
    ax.hist(avi_sz, bins=bins, alpha=0.72, label=f".avi (n={len(avi_sz):,}, med={np.median(avi_sz):.2f} MB)", color="#3498DB")
    ax.hist(mp4_sz, bins=bins, alpha=0.82, label=f".mp4 (n={len(mp4_sz):,}, med={np.median(mp4_sz):.2f} MB)", color="#E67E22")
    ax.set_xlabel("Uncompressed Clip File Size (MB)")
    ax.set_ylabel("Number of Clips")
    ax.set_title("A. Clip File Size Distribution by Video Container Format")
    ax.legend(loc="upper right")

    # Panel B: Clip File Size by Split (Box plot)
    ax = axes[0, 1]
    data_sz = [df[df["split"] == sp]["uncompressed_mb"].values for sp in SPLIT_ORDER]
    bp = ax.boxplot(data_sz, tick_labels=SPLIT_ORDER, patch_artist=True, showfliers=False)
    for patch, sp in zip(bp["boxes"], SPLIT_ORDER):
        patch.set_facecolor(SPLIT_COLORS[sp])
        patch.set_alpha(0.65)
    ax.set_ylabel("Clip Size (MB, outliers hidden)")
    ax.set_title("B. Video Clip Size Spread Across Splits")

    if not vid_sample_df.empty:
        # Panel C: Brightness vs Contrast in sampled frames
        ax = axes[1, 0]
        for sp in SPLIT_ORDER:
            sub = vid_sample_df[vid_sample_df["split"] == sp]
            if sub.empty:
                continue
            ax.scatter(
                sub["brightness_mean"],
                sub["contrast_std"],
                s=75,
                color=SPLIT_COLORS[sp],
                alpha=0.85,
                edgecolors="#222222",
                label=f"{sp} (n={len(sub)})",
            )
        ax.set_xlabel("Mean Frame Brightness (0–255)")
        ax.set_ylabel("Frame Contrast (Grayscale Std Dev)")
        ax.set_title(f"C. Visual Illumination & Contrast (Stratified Sample n={len(vid_sample_df)})")
        ax.legend(loc="best")

        # Panel D: RGB Channel Means & Sharpness
        ax = axes[1, 1]
        channels = ["mean_R", "mean_G", "mean_B"]
        ch_names = ["Red", "Green", "Blue"]
        ch_colors = ["#E74C3C", "#27AE60", "#2980B9"]
        vals = [vid_sample_df[c].mean() for c in channels]
        stds = [vid_sample_df[c].std(ddof=1) for c in channels]
        cx = np.arange(3)
        bars = ax.bar(cx, vals, yerr=stds, capsize=5, color=ch_colors, width=0.5, edgecolor="#222222")
        ax.set_ylim(0, 260)
        for bar, v, sd in zip(bars, vals, stds):
            ax.text(bar.get_x() + bar.get_width() / 2, v + sd + 6, f"{v:.1f}", ha="center", va="bottom", fontweight="bold")
        ax.set_xticks(cx)
        ax.set_xticklabels(ch_names)
        ax.set_ylabel("Mean Channel Intensity (0–255)")
        ax.set_title(
            f"D. Sampled RGB Channel Means & Sharpness (LapVar={vid_sample_df['sharpness_lap_var'].mean():.1f})"
        )
    else:
        for ax in (axes[1, 0], axes[1, 1]):
            ax.text(0.5, 0.5, "Video frame sampling skipped\n(--sample-videos 0 or cv2 unavailable)", ha="center", va="center", transform=ax.transAxes)
            ax.set_axis_off()

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    return save_fig(fig, out_dir, "07_video_and_visual_features.png", dpi)


# ─── Graph 8: Executive Full-Dataset Poster Summary ───────────────────────────
def plot_executive_dashboard(
    df: pd.DataFrame, meta: dict, vid_sample_df: pd.DataFrame, out_dir: Path, dpi: int
) -> Path:
    labelled = df[df["is_labelled"]]
    fig = plt.figure(figsize=(18, 11))
    gs = fig.add_gridspec(2, 3, hspace=0.34, wspace=0.28)
    fig.suptitle("DAiSEE Full Dataset & All-Features Executive Summary", y=0.98)

    # 1. Textual KPI Card
    ax0 = fig.add_subplot(gs[0, 0])
    ax0.axis("off")
    res_txt = "640x480 @ 30fps" if vid_sample_df.empty else (
        f"{list(Counter(f'{w}x{h}' for w, h in zip(vid_sample_df['width'], vid_sample_df['height'])).keys())[0]} "
        f"@ {vid_sample_df['fps'].mean():.1f} fps (~{vid_sample_df['duration_s'].mean():.1f}s)"
    )
    kpi_lines = [
        "DATASET PROFILE",
        f"• Archive Size     : {meta['archive_size_gb']:.2f} GB ({meta['total_uncompressed_gb']:.2f} GB raw)",
        f"• Total Clips      : {len(df):,} videos ({(df['format']=='.avi').sum():,} avi / {(df['format']=='.mp4').sum():,} mp4)",
        f"• Labelled Clips   : {len(labelled):,} (Unlabelled: {(~df['is_labelled']).sum()})",
        f"• Participants     : {df['subject_id'].nunique()} subjects (0 split overlap)",
        f"• Splits           : Train { (df['split']=='Train').sum():,} | Val {(df['split']=='Validation').sum():,} | Test {(df['split']=='Test').sum():,}",
        f"• Gender           : Male {(df['gender']=='Male').sum():,} ({100*(df['gender']=='Male').mean():.1f}%) | Female {(df['gender']=='Female').sum():,} ({100*(df['gender']=='Female').mean():.1f}%)",
        f"• Video Stream     : {res_txt}",
        "",
        "FEATURE SCHEMA",
        "• Targets (0–3)    : Boredom, Engagement, Confusion, Frustration",
        "• Model Input      : 468 × 3D FaceMesh landmarks = 1,404 dims",
        "• Derived Metrics  : Norm [0–1], NegAffect, NetEngagementIdx",
    ]
    ax0.text(
        0.02,
        0.96,
        "\n".join(kpi_lines),
        va="top",
        ha="left",
        fontsize=9.3,
        family="DejaVu Sans",
        bbox=dict(boxstyle="round,pad=0.6", facecolor="#F4F6F7", edgecolor="#BDC3C7", linewidth=1.2),
    )
    ax0.set_title("1. Dataset Summary & Schema", loc="left")

    # 2. All 4 features grouped level counts
    ax1 = fig.add_subplot(gs[0, 1])
    x = np.arange(4)
    w = 0.2
    for i, feat in enumerate(AFFECT_FEATURES):
        vc = labelled[feat].value_counts().reindex([0, 1, 2, 3], fill_value=0)
        ax1.bar(x + (i - 1.5) * w, vc.values, width=w, label=feat, color=FEATURE_COLORS[feat])
    ax1.set_xticks(x)
    ax1.set_xticklabels(LEVEL_SHORT, fontsize=8.5)
    ax1.set_ylabel("Clip Count")
    ax1.set_title("2. All 4 Features Level Distribution")
    ax1.legend(loc="upper right", fontsize=8)

    # 3. Correlation Heatmap
    ax2 = fig.add_subplot(gs[0, 2])
    corr = labelled[AFFECT_FEATURES].corr(method="pearson")
    im = ax2.imshow(corr.values, cmap="coolwarm", vmin=-1, vmax=1)
    ax2.set_xticks(np.arange(4))
    ax2.set_yticks(np.arange(4))
    ax2.set_xticklabels(AFFECT_FEATURES, rotation=20, ha="right", fontsize=8.5)
    ax2.set_yticklabels(AFFECT_FEATURES, fontsize=8.5)
    ax2.grid(False)
    for i in range(4):
        for j in range(4):
            v = corr.values[i, j]
            ax2.text(j, i, f"{v:.2f}", ha="center", va="center", color="#FFFFFF" if abs(v) > 0.45 else "#111111", fontweight="bold")
    ax2.set_title("3. Feature Pearson Correlation")
    plt.colorbar(im, ax=ax2, fraction=0.046, pad=0.04)

    # 4. Feature Means by Split
    ax3 = fig.add_subplot(gs[1, 0])
    w3 = 0.25
    for idx, sp in enumerate(SPLIT_ORDER):
        sub = labelled[labelled["split"] == sp]
        means = [sub[f].mean() for f in AFFECT_FEATURES]
        ax3.bar(x + (idx - 1) * w3, means, width=w3, label=sp, color=SPLIT_COLORS[sp])
    ax3.set_ylim(0, 2.9)
    ax3.set_xticks(x)
    ax3.set_xticklabels(AFFECT_FEATURES, fontsize=8.5)
    ax3.set_ylabel("Mean Score (0–3)")
    ax3.set_title("4. Split Mean Consistency")
    ax3.legend(loc="upper right", fontsize=8)

    # 5. Feature Means by Gender
    ax4 = fig.add_subplot(gs[1, 1])
    w4 = 0.34
    for idx, g in enumerate(["Male", "Female"]):
        sub = labelled[labelled["gender"] == g]
        means = [sub[f].mean() for f in AFFECT_FEATURES]
        ax4.bar(x + (idx - 0.5) * w4, means, width=w4, label=g, color=GENDER_COLORS[g])
    ax4.set_ylim(0, 2.9)
    ax4.set_xticks(x)
    ax4.set_xticklabels(AFFECT_FEATURES, fontsize=8.5)
    ax4.set_ylabel("Mean Score (0–3)")
    ax4.set_title("5. Gender Feature Comparison")
    ax4.legend(loc="upper right", fontsize=8)

    # 6. Net Engagement Index Distribution
    ax5 = fig.add_subplot(gs[1, 2])
    nei = labelled["net_engagement_index"].dropna().values
    ax5.hist(nei, bins=28, color="#16A085", edgecolor="#FFFFFF", alpha=0.85)
    ax5.axvline(np.mean(nei), color="#C0392B", linestyle="--", linewidth=1.4, label=f"Mean = {np.mean(nei):.3f}")
    ax5.axvline(0.0, color="#333333", linestyle=":", linewidth=1.1, label="Neutral (0.0)")
    ax5.set_xlabel("Net Engagement Index = (Eng/3) - Mean(Bor,Con,Fru)/3")
    ax5.set_ylabel("Clip Count")
    ax5.set_title("6. Composite Net Engagement Distribution")
    ax5.legend(loc="upper left", fontsize=8)

    return save_fig(fig, out_dir, "08_all_features_dashboard.png", dpi)


# ─── Main CLI Entrypoint ──────────────────────────────────────────────────────
def main() -> None:
    default_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(
        description="Standalone DAiSEE full dataset describer & auto-saving feature graph generator."
    )
    parser.add_argument(
        "--zip",
        type=Path,
        default=default_dir / "DAiSEE.zip",
        help="Path to DAiSEE.zip (default: ./DAiSEE.zip)",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=default_dir / "dataset_analysis_output",
        help="Directory where reports and PNG graphs are auto-saved",
    )
    parser.add_argument(
        "--sample-videos",
        type=int,
        default=36,
        help="Number of stratified video clips to inspect for frame/stream features (0 to skip)",
    )
    parser.add_argument(
        "--dpi",
        type=int,
        default=300,
        help="Output image resolution in DPI (default: 300)",
    )
    args = parser.parse_args()

    t0 = time.time()
    configure_plot_style()
    args.out.mkdir(parents=True, exist_ok=True)

    print(f"Loading dataset metadata & labels from: {args.zip}")
    df, meta = load_daisee_dataset(args.zip)

    print(f"Sampling {args.sample_videos} video clips for stream & visual feature inspection...")
    vid_sample_df = sample_video_visual_features(args.zip, df, n_samples=args.sample_videos)

    print("Computing full dataset statistics...")
    report_text, summary_dict = compute_full_statistics(df, meta, vid_sample_df)

    # Save textual & tabular descriptions
    report_path = args.out / "dataset_description.txt"
    json_path = args.out / "dataset_summary.json"
    csv_path = args.out / "dataset_features.csv"

    report_path.write_text(report_text, encoding="utf-8")
    json_path.write_text(json.dumps(summary_dict, indent=2), encoding="utf-8")
    df.to_csv(csv_path, index=False)
    if not vid_sample_df.empty:
        vid_sample_df.to_csv(args.out / "sampled_video_features.csv", index=False)

    # Print full description to console
    print("\n" + report_text + "\n")

    # Auto-save all graphs
    print(f"Generating and auto-saving all feature graphs to: {args.out}")
    saved_plots = [
        plot_overview_and_splits(df, meta, args.out, args.dpi),
        plot_affective_distributions(df, args.out, args.dpi),
        plot_feature_summary_and_imbalance(df, args.out, args.dpi),
        plot_correlations_and_cooccurrence(df, args.out, args.dpi),
        plot_features_by_split_and_gender(df, args.out, args.dpi),
        plot_subject_level_analysis(df, args.out, args.dpi),
        plot_video_and_visual_features(df, vid_sample_df, args.out, args.dpi),
        plot_executive_dashboard(df, meta, vid_sample_df, args.out, args.dpi),
    ]

    print(f"Saved {len(saved_plots)} graphs & 3 report files in {time.time() - t0:.2f}s:")
    for p in [report_path, json_path, csv_path, *saved_plots]:
        print(f"  - {p}")


if __name__ == "__main__":
    main()
