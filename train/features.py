"""
Shared Feature Engineering for DAiSEE Engagement Model
====================================================
Converts raw MediaPipe FaceMesh landmarks (T, 468, 3) into translation- and
scale-invariant 3D landmarks plus 24 affective/pose geometric features and their
temporal velocities (T, 1452).

Mirrored in `src/vision/landmarkFeatures.js` so browser inference uses the
exact same preprocessing math.
"""

from __future__ import annotations

import numpy as np

N_LANDMARKS = 468
GEOM_DIM = 24
FRAME_FEAT_DIM = N_LANDMARKS * 3 + GEOM_DIM + GEOM_DIM  # 1404 + 24 + 24 = 1452


def _dist3(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a - b))


def _dist2(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a[:2] - b[:2]))


def extract_frame_features(lm: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    Given raw landmarks (468, 3) in normalized image coords [0, 1],
    return:
      - full_static: (1428,) = normalized 3D landmarks (1404) + geometric (24)
      - geom:        (24,)   = affective, gaze/eye, mouth, brow, pose, framing
    """
    anchor = lm[1]  # nose tip
    iod = max(_dist3(lm[263], lm[33]), 1e-4)  # 3D inter-ocular distance

    norm_lm = np.clip((lm - anchor) / iod, -5.0, 5.0).reshape(-1).astype(np.float32)

    eye_mid = 0.5 * (lm[33] + lm[263])
    yaw_proxy = float((lm[1, 0] - eye_mid[0]) / iod)
    pitch_proxy = float((lm[1, 1] - eye_mid[1]) / iod)

    eye_vec = lm[263, :2] - lm[33, :2]
    eye_len2 = max(float(np.linalg.norm(eye_vec)), 1e-4)
    roll_sin = float(eye_vec[1] / eye_len2)
    roll_cos = float(eye_vec[0] / eye_len2)

    z_yaw_diff = float((lm[263, 2] - lm[33, 2]) / iod)
    z_pitch_diff = float((lm[152, 2] - lm[10, 2]) / iod)

    # Eye Aspect Ratios (openness / drowsiness / blink)
    ear_r = _dist3(lm[159], lm[145]) / max(_dist3(lm[33], lm[133]), 1e-4)
    ear_l = _dist3(lm[386], lm[374]) / max(_dist3(lm[263], lm[362]), 1e-4)
    ear_mean = 0.5 * (ear_r + ear_l)
    ear_asym = abs(ear_l - ear_r)

    # Mouth features (talking / yawning / smiling)
    mouth_w = _dist3(lm[291], lm[61])
    mar = _dist3(lm[13], lm[14]) / max(mouth_w, 1e-4)
    mouth_width_norm = mouth_w / iod
    mouth_center_y = 0.5 * (lm[13, 1] + lm[14, 1])
    corners_y = 0.5 * (lm[61, 1] + lm[291, 1])
    smile_proxy = float((mouth_center_y - corners_y) / iod)

    # Eyebrow features (confusion / frustration / concentration)
    brow_h_r = _dist3(lm[52], lm[159]) / iod
    brow_h_l = _dist3(lm[282], lm[386]) / iod
    brow_furrow = _dist3(lm[285], lm[55]) / iod
    brow_tilt_r = float((lm[55, 1] - lm[52, 1]) / iod)
    brow_tilt_l = float((lm[285, 1] - lm[282, 1]) / iod)

    # Framing & cheek asymmetry
    face_w = _dist2(lm[454], lm[234])
    face_h = _dist2(lm[152], lm[10])
    center_x = float(lm[1, 0] - 0.5)
    center_y = float(lm[1, 1] - 0.5)
    cheek_r = _dist2(lm[1], lm[234])
    cheek_l = _dist2(lm[454], lm[1])
    aspect_yaw = float((cheek_r - cheek_l) / max(face_w, 1e-4))

    geom = np.array(
        [
            yaw_proxy,
            pitch_proxy,
            roll_sin,
            roll_cos,
            z_yaw_diff,
            z_pitch_diff,
            ear_r,
            ear_l,
            ear_mean,
            ear_asym,
            mar,
            mouth_width_norm,
            smile_proxy,
            brow_h_r,
            brow_h_l,
            brow_furrow,
            brow_tilt_r,
            brow_tilt_l,
            face_w,
            face_h,
            center_x,
            center_y,
            aspect_yaw,
            iod,
        ],
        dtype=np.float32,
    )
    geom = np.clip(geom, -10.0, 10.0)
    static = np.concatenate([norm_lm, geom], axis=0)
    return static, geom


def build_sequence_features(seq: np.ndarray) -> np.ndarray:
    """
    seq: (T, 468, 3) raw landmarks -> (T, 1452) float32 feature sequence.
    """
    T = seq.shape[0]
    statics = []
    geoms = []
    for t in range(T):
        st, gm = extract_frame_features(seq[t])
        statics.append(st)
        geoms.append(gm)
    statics_arr = np.stack(statics, axis=0)
    geoms_arr = np.stack(geoms, axis=0)

    deltas = np.zeros_like(geoms_arr)
    if T > 1:
        deltas[1:] = geoms_arr[1:] - geoms_arr[:-1]
    deltas = np.clip(deltas, -5.0, 5.0)
    return np.concatenate([statics_arr, deltas], axis=1).astype(np.float32)


def build_dataset_features(landmarks: np.ndarray) -> np.ndarray:
    """
    landmarks: (N, T, 468, 3) -> (N, T, 1452) float32.
    """
    N, T = landmarks.shape[0], landmarks.shape[1]
    out = np.empty((N, T, FRAME_FEAT_DIM), dtype=np.float32)
    for i in range(N):
        out[i] = build_sequence_features(landmarks[i])
    return out
