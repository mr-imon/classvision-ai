"""
DAiSEE Landmark & Affective Feature Extractor (Cached)
====================================================
Extracts T uniformly-spaced frames per clip from DAiSEE.zip (both .avi and .mp4),
runs MediaPipe FaceMesh (468 3D landmarks) in parallel across CPU workers,
preserves the official subject-disjoint splits (Train / Validation / Test),
and caches the raw landmark sequences to disk so model experiments run in seconds.
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import shutil
import tempfile
import time
import zipfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np

FRAMES_PER_CLIP = 6
N_LANDMARKS = 468
DEFAULT_CACHE = Path(__file__).parent / "cache" / "daisee_landmarks_t6.npz"
DEFAULT_ZIP = Path(__file__).parent.parent / "DAiSEE.zip"


def read_all_labels(zf: zipfile.ZipFile) -> dict[str, dict]:
    """
    Load labels from TrainLabels, ValidationLabels, TestLabels, and AllLabels.
    Split-specific CSVs take precedence over AllLabels.csv so every labelled
    clip (including the 415 only present in AllLabels.csv) is covered.
    """
    csv_priority = [
        "DAiSEE/Labels/AllLabels.csv",
        "DAiSEE/Labels/TrainLabels.csv",
        "DAiSEE/Labels/ValidationLabels.csv",
        "DAiSEE/Labels/TestLabels.csv",
    ]
    rows: dict[str, dict] = {}
    for csv_path in csv_priority:
        if csv_path not in zf.namelist():
            continue
        with zf.open(csv_path) as f:
            text = f.read().decode("utf-8", errors="replace")
        reader = csv.DictReader(io.StringIO(text))
        reader.fieldnames = [name.strip() for name in (reader.fieldnames or [])]
        for row in reader:
            clip_id = row["ClipID"].strip()
            stem = Path(clip_id).stem
            rows[stem] = {
                "boredom": int(row["Boredom"]),
                "engagement": int(row["Engagement"]),
                "confusion": int(row["Confusion"]),
                "frustration": int(row["Frustration"]),
            }
    return rows


def collect_clip_manifest(zf: zipfile.ZipFile, labels: dict[str, dict]) -> list[dict]:
    """
    Build manifest of all labelled clips (.avi and .mp4) with official split
    and subject_id parsed directly from the DAiSEE archive path:
        DAiSEE/DataSet/<Split>/<SubjectID>/<ClipID>/<ClipFile>
    """
    manifest = []
    for name in zf.namelist():
        if not name.endswith((".avi", ".mp4")):
            continue
        parts = name.split("/")
        if len(parts) < 5:
            continue
        split_name = parts[2]
        subject_id = parts[3]
        clip_id = Path(name).stem
        if clip_id not in labels:
            continue
        manifest.append(
            {
                "clip_id": clip_id,
                "zip_path": name,
                "split": split_name,
                "subject_id": subject_id,
                "ext": Path(name).suffix.lower(),
                "labels": labels[clip_id],
            }
        )
    return manifest


def _extract_batch(args: tuple) -> list[dict]:
    """Worker process: extract T-frame landmark sequence for a chunk of clips."""
    zip_path, batch, frames_per_clip = args
    zf = zipfile.ZipFile(zip_path, "r")
    face_mesh = mp.solutions.face_mesh.FaceMesh(
        static_image_mode=True,
        max_num_faces=1,
        refine_landmarks=False,
        min_detection_confidence=0.4,
    )
    tmp_dir = tempfile.mkdtemp(prefix="daisee_worker_")
    results = []

    try:
        for item in batch:
            clip_id = item["clip_id"]
            ext = item["ext"]
            tmp_file = os.path.join(tmp_dir, f"{clip_id}{ext}")
            try:
                with zf.open(item["zip_path"]) as src, open(tmp_file, "wb") as dst:
                    dst.write(src.read())

                cap = cv2.VideoCapture(tmp_file)
                total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
                seq = np.zeros((frames_per_clip, N_LANDMARKS, 3), dtype=np.float32)
                valid_mask = np.zeros((frames_per_clip,), dtype=np.uint8)

                if total > 0:
                    indices = np.linspace(
                        0, max(total - 1, 0), frames_per_clip, dtype=int
                    )
                    for t_idx, frame_idx in enumerate(indices):
                        cap.set(cv2.CAP_PROP_POS_FRAMES, int(frame_idx))
                        ret, frame = cap.read()
                        if not ret:
                            continue
                        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                        res = face_mesh.process(rgb)
                        if res.multi_face_landmarks:
                            lm = res.multi_face_landmarks[0].landmark
                            seq[t_idx] = np.array(
                                [[l.x, l.y, l.z] for l in lm], dtype=np.float32
                            )
                            valid_mask[t_idx] = 1
                cap.release()

                if int(valid_mask.sum()) > 0:
                    # Forward/backward fill missing frames so every clip has T valid frames
                    valid_indices = np.where(valid_mask == 1)[0]
                    for t_idx in range(frames_per_clip):
                        if valid_mask[t_idx] == 0:
                            nearest = valid_indices[
                                int(np.argmin(np.abs(valid_indices - t_idx)))
                            ]
                            seq[t_idx] = seq[nearest]
                    lbl = item["labels"]
                    results.append(
                        {
                            "clip_id": clip_id,
                            "split": item["split"],
                            "subject_id": item["subject_id"],
                            "ext": ext,
                            "seq": seq,
                            "valid_frames": int(valid_mask.sum()),
                            "y": [
                                lbl["boredom"],
                                lbl["engagement"],
                                lbl["confusion"],
                                lbl["frustration"],
                            ],
                        }
                    )
            except Exception:
                pass
            finally:
                if os.path.exists(tmp_file):
                    os.remove(tmp_file)
    finally:
        face_mesh.close()
        zf.close()
        shutil.rmtree(tmp_dir, ignore_errors=True)

    return results


def extract_and_cache(
    zip_path: Path = DEFAULT_ZIP,
    cache_path: Path = DEFAULT_CACHE,
    frames_per_clip: int = FRAMES_PER_CLIP,
    workers: int | None = None,
    limit: int = 0,
) -> Path:
    t0 = time.time()
    zf = zipfile.ZipFile(zip_path, "r")
    labels = read_all_labels(zf)
    manifest = collect_clip_manifest(zf, labels)
    zf.close()

    if limit > 0:
        manifest = manifest[:limit]

    n_workers = workers or min(os.cpu_count() or 4, 8)
    chunk_size = max(1, (len(manifest) + n_workers * 4 - 1) // (n_workers * 4))
    batches = [
        (str(zip_path), manifest[i : i + chunk_size], frames_per_clip)
        for i in range(0, len(manifest), chunk_size)
    ]

    print(
        f"Extracting {frames_per_clip}-frame landmarks for {len(manifest)} clips "
        f"using {n_workers} workers ({len(batches)} batches)...",
        flush=True,
    )

    all_records = []
    done_clips = 0
    with ProcessPoolExecutor(max_workers=n_workers) as executor:
        futures = [executor.submit(_extract_batch, b) for b in batches]
        for idx, fut in enumerate(as_completed(futures), 1):
            batch_res = fut.result()
            all_records.extend(batch_res)
            done_clips += len(batches[idx - 1][1]) if idx <= len(batches) else 0
            if idx % 4 == 0 or idx == len(futures):
                elapsed = time.time() - t0
                print(
                    f"  Batch {idx}/{len(futures)} | kept={len(all_records)} "
                    f"| elapsed={elapsed:.1f}s",
                    flush=True,
                )

    # Sort deterministically by (split, subject_id, clip_id)
    all_records.sort(key=lambda r: (r["split"], r["subject_id"], r["clip_id"]))

    landmarks = np.stack([r["seq"] for r in all_records], axis=0).astype(np.float32)
    labels_arr = np.array([r["y"] for r in all_records], dtype=np.int32)
    splits = np.array([r["split"] for r in all_records])
    subjects = np.array([r["subject_id"] for r in all_records])
    clip_ids = np.array([r["clip_id"] for r in all_records])
    exts = np.array([r["ext"] for r in all_records])
    valid_frames = np.array([r["valid_frames"] for r in all_records], dtype=np.int32)

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        cache_path,
        landmarks=landmarks,
        labels=labels_arr,
        splits=splits,
        subjects=subjects,
        clip_ids=clip_ids,
        exts=exts,
        valid_frames=valid_frames,
        frames_per_clip=np.array([frames_per_clip], dtype=np.int32),
    )

    elapsed = time.time() - t0
    print(
        f"Saved {len(all_records)}/{len(manifest)} clips to {cache_path} "
        f"in {elapsed:.1f}s ({cache_path.stat().st_size / (1024*1024):.1f} MB)",
        flush=True,
    )
    return cache_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--zip", type=Path, default=DEFAULT_ZIP)
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--frames", type=int, default=FRAMES_PER_CLIP)
    parser.add_argument("--workers", type=int, default=0)
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()
    extract_and_cache(
        zip_path=args.zip,
        cache_path=args.cache,
        frames_per_clip=args.frames,
        workers=args.workers or None,
        limit=args.limit,
    )
