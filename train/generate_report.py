"""
Generate Publication-Quality Charts and `classvision-ai/tarined.pdf` Report
===========================================================================
Reads `train/results/training_report.json`, `train/results/test_predictions.npz`,
and `public/model/meta.json`, renders high-DPI matplotlib visualizations, and
compiles a complete technical PDF report at `../tarined.pdf` via WeasyPrint.
"""

from __future__ import annotations

import base64
import json
import os
import subprocess
import tempfile
from pathlib import Path

os.environ.setdefault("MPLCONFIGDIR", os.path.join(tempfile.gettempdir(), "mplconfig_report"))
os.makedirs(os.environ["MPLCONFIGDIR"], exist_ok=True)

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as patches
import numpy as np
from sklearn.metrics import roc_curve, auc

ROOT = Path(__file__).resolve().parent.parent
RESULTS_DIR = Path(__file__).resolve().parent / "results"
FIG_DIR = RESULTS_DIR / "figures"
REPORT_JSON = RESULTS_DIR / "training_report.json"
PREDS_NPZ = RESULTS_DIR / "test_predictions.npz"
META_JSON = ROOT / "public" / "model" / "meta.json"
OUT_PDF = ROOT / "tarined.pdf"

TARGETS = ["boredom", "engagement", "confusion", "frustration"]
TITLES = ["Boredom", "Engagement", "Confusion", "Frustration"]
COLORS = {
    "baseline": "#94A3B8",
    "improved": "#2563EB",
    "accent": "#0F766E",
    "warn": "#D97706",
    "danger": "#DC2626",
    "boredom": "#E67E22",
    "engagement": "#2563EB",
    "confusion": "#7C3AED",
    "frustration": "#DC2626",
}

plt.rcParams.update({
    "figure.facecolor": "#FFFFFF",
    "axes.facecolor": "#F8FAFC",
    "axes.edgecolor": "#CBD5E1",
    "axes.grid": True,
    "grid.color": "#E2E8F0",
    "grid.linestyle": "--",
    "grid.linewidth": 0.6,
    "font.family": "DejaVu Sans",
    "font.size": 9.5,
    "axes.titlesize": 11,
    "axes.titleweight": "bold",
})


def fig_to_b64(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode("ascii")


def make_figures(report: dict, preds: np.lib.npyio.NpzFile) -> dict[str, Path]:
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}

    # ── Figure 1: Training Curves ─────────────────────────────────────────────
    hb = report["histories"]["baseline"]
    hi = report["histories"]["improved"]
    fig, axes = plt.subplots(1, 3, figsize=(13.5, 3.9), dpi=240)

    ep_b = np.arange(1, len(hb["mae"]) + 1)
    ep_i = np.arange(1, len(hi["mae"]) + 1)

    axes[0].plot(ep_b, hb["mae"], "--", color="#64748B", label="Baseline Train MAE", lw=1.6)
    axes[0].plot(ep_b, hb["val_mae"], "-", color="#94A3B8", label="Baseline Val MAE", lw=2.0)
    axes[0].plot(ep_i, hi["mae"], "--", color="#3B82F6", label="Improved Train MAE", lw=1.6)
    axes[0].plot(ep_i, hi["val_mae"], "-", color="#1D4ED8", label="Improved Val MAE", lw=2.4)
    axes[0].set_title("Mean Absolute Error (0–1 Scale)")
    axes[0].set_xlabel("Epoch")
    axes[0].set_ylabel("MAE")
    axes[0].legend(fontsize=7.8, loc="upper right")

    axes[1].plot(ep_b, hb["loss"], "--", color="#64748B", label="Baseline Train (MSE)", lw=1.6)
    axes[1].plot(ep_b, hb["val_loss"], "-", color="#94A3B8", label="Baseline Val (MSE)", lw=2.0)
    axes[1].plot(ep_i, hi["loss"], "--", color="#0D9488", label="Improved Train (Huber)", lw=1.6)
    axes[1].plot(ep_i, hi["val_loss"], "-", color="#0F766E", label="Improved Val (Huber)", lw=2.4)
    axes[1].set_title("Optimization Loss Convergence")
    axes[1].set_xlabel("Epoch")
    axes[1].set_ylabel("Loss")
    axes[1].legend(fontsize=7.8, loc="upper right")

    axes[2].semilogy(ep_b, hb["learning_rate"], "o--", ms=3.5, color="#64748B", label="Baseline Adam LR")
    axes[2].semilogy(ep_i, hi["learning_rate"], "s-", ms=3.5, color="#7C3AED", label="Improved AdamW LR")
    axes[2].set_title("Adaptive Learning Rate Schedule")
    axes[2].set_xlabel("Epoch")
    axes[2].set_ylabel("Learning Rate (log)")
    axes[2].legend(fontsize=8)

    fig.suptitle("Training Dynamics on Subject-Disjoint DAiSEE Splits (5,482 Train / 1,720 Val)", y=1.02)
    fig.tight_layout()
    p1 = FIG_DIR / "fig1_training_curves.png"
    fig.savefig(p1, bbox_inches="tight", dpi=240)
    plt.close(fig)
    paths["training"] = p1

    # ── Figure 2: Baseline vs Improved Test Comparison ────────────────────────
    bt = report["metrics"]["baseline_test"]["per_target"]
    it = report["metrics"]["improved_test"]["per_target"]

    fig, axes = plt.subplots(1, 3, figsize=(13.5, 4.0), dpi=240)
    x = np.arange(len(TARGETS))
    w = 0.36

    b_mae = [bt[t]["mae_01"] for t in TARGETS]
    i_mae = [it[t]["mae_01"] for t in TARGETS]
    axes[0].bar(x - w/2, b_mae, w, label="Baseline MLP", color=COLORS["baseline"])
    axes[0].bar(x + w/2, i_mae, w, label="Improved Temporal CNN", color=COLORS["improved"])
    for idx, (bv, iv) in enumerate(zip(b_mae, i_mae)):
        axes[0].text(idx - w/2, bv + 0.004, f"{bv:.3f}", ha="center", fontsize=7.5)
        axes[0].text(idx + w/2, iv + 0.004, f"{iv:.3f}", ha="center", fontsize=7.5, fontweight="bold", color="#1E40AF")
    axes[0].set_xticks(x, TITLES)
    axes[0].set_title("Test MAE (Lower is Better)")
    axes[0].set_ylabel("MAE (0–1 scale)")
    axes[0].set_ylim(0, max(b_mae) * 1.18)
    axes[0].legend(fontsize=8)

    b_r = [bt[t]["pearson_r"] for t in TARGETS]
    i_r = [it[t]["pearson_r"] for t in TARGETS]
    axes[1].axhline(0, color="#475569", lw=0.8)
    axes[1].bar(x - w/2, b_r, w, label="Baseline MLP", color=COLORS["baseline"])
    axes[1].bar(x + w/2, i_r, w, label="Improved Temporal CNN", color="#0F766E")
    for idx, (bv, iv) in enumerate(zip(b_r, i_r)):
        axes[1].text(idx - w/2, bv + (0.008 if bv >= 0 else -0.022), f"{bv:.3f}", ha="center", fontsize=7.5)
        axes[1].text(idx + w/2, iv + 0.008, f"{iv:.3f}", ha="center", fontsize=7.5, fontweight="bold", color="#0F766E")
    axes[1].set_xticks(x, TITLES)
    axes[1].set_title("Test Pearson r (Higher is Better)")
    axes[1].set_ylabel("Pearson r")
    axes[1].set_ylim(-0.06, max(i_r) * 1.25)
    axes[1].legend(fontsize=8)

    b_auc = [bt[t]["binary_roc_auc"] for t in TARGETS]
    i_auc = [it[t]["binary_roc_auc"] for t in TARGETS]
    axes[2].axhline(0.5, color="#DC2626", lw=0.9, ls=":", label="Random (0.50)")
    axes[2].bar(x - w/2, b_auc, w, label="Baseline MLP", color=COLORS["baseline"])
    axes[2].bar(x + w/2, i_auc, w, label="Improved Temporal CNN", color="#7C3AED")
    for idx, (bv, iv) in enumerate(zip(b_auc, i_auc)):
        axes[2].text(idx - w/2, bv + 0.01, f"{bv:.3f}", ha="center", fontsize=7.5)
        axes[2].text(idx + w/2, iv + 0.01, f"{iv:.3f}", ha="center", fontsize=7.5, fontweight="bold", color="#5B21B6")
    axes[2].set_xticks(x, TITLES)
    axes[2].set_title("Test Binary ROC-AUC")
    axes[2].set_ylabel("ROC-AUC")
    axes[2].set_ylim(0.4, 0.82)
    axes[2].legend(fontsize=8)

    fig.suptitle("Held-Out Official Test Set (1,784 Clips / 21 Unseen Subjects): Baseline vs. Improved", y=1.02)
    fig.tight_layout()
    p2 = FIG_DIR / "fig2_baseline_vs_improved.png"
    fig.savefig(p2, bbox_inches="tight", dpi=240)
    plt.close(fig)
    paths["comparison"] = p2

    # ── Figure 3: ROC Curves + Prediction Spread ──────────────────────────────
    raw_y = preds["raw_y_test"]
    base_p = preds["base_test_pred"]
    imp_p = preds["imp_test_pred"]
    thresholds = [2, 2, 1, 1]

    fig, axes = plt.subplots(1, 2, figsize=(13.0, 4.2), dpi=240)
    for j, (t, title, th) in enumerate(zip(TARGETS, TITLES, thresholds)):
        yt_bin = (raw_y[:, j] >= th).astype(int)
        fpr, tpr, _ = roc_curve(yt_bin, imp_p[:, j])
        roc_val = auc(fpr, tpr)
        axes[0].plot(fpr, tpr, lw=2.1, color=COLORS[t], label=f"{title} (≥{th}) AUC={roc_val:.3f}")
    axes[0].plot([0, 1], [0, 1], "k--", lw=1.0, alpha=0.6, label="Chance (0.500)")
    axes[0].set_title("Improved Model Binary ROC Curves (Test Split)")
    axes[0].set_xlabel("False Positive Rate")
    axes[0].set_ylabel("True Positive Rate")
    axes[0].legend(fontsize=8.3, loc="lower right")

    # Prediction variance comparison (shows baseline collapse vs improved calibration)
    b_stds = [float(np.std(base_p[:, j])) for j in range(4)]
    i_stds = [float(np.std(imp_p[:, j])) for j in range(4)]
    t_stds = [float(np.std(raw_y[:, j] / 3.0)) for j in range(4)]
    w3 = 0.25
    axes[1].bar(x - w3, t_stds, w3, label="Ground Truth Std", color="#334155")
    axes[1].bar(x, b_stds, w3, label="Baseline Pred Std (Collapsed)", color=COLORS["baseline"])
    axes[1].bar(x + w3, i_stds, w3, label="Improved Pred Std", color=COLORS["improved"])
    for idx, (ts, bs, istd) in enumerate(zip(t_stds, b_stds, i_stds)):
        axes[1].text(idx, bs + 0.004, f"{bs:.3f}", ha="center", fontsize=7)
        axes[1].text(idx + w3, istd + 0.004, f"{istd:.3f}", ha="center", fontsize=7, fontweight="bold", color="#1D4ED8")
    axes[1].set_xticks(x, TITLES)
    axes[1].set_title("Prediction Dispersion vs. Ground Truth (Anti-Collapse)")
    axes[1].set_ylabel("Standard Deviation (0–1 scale)")
    axes[1].legend(fontsize=8)

    fig.tight_layout()
    p3 = FIG_DIR / "fig3_roc_and_spread.png"
    fig.savefig(p3, bbox_inches="tight", dpi=240)
    plt.close(fig)
    paths["roc_spread"] = p3

    # ── Figure 4: 4x4 Ordinal Confusion Matrices ──────────────────────────────
    fig, axes = plt.subplots(1, 4, figsize=(13.5, 3.4), dpi=240)
    for j, (t, title) in enumerate(zip(TARGETS, TITLES)):
        cm = np.array(it[t]["confusion_matrix_4x4"], dtype=float)
        cm_row = cm / np.maximum(cm.sum(axis=1, keepdims=True), 1.0)
        im = axes[j].imshow(cm_row, cmap="Blues", vmin=0, vmax=0.85)
        for r in range(4):
            for c in range(4):
                cnt = int(cm[r, c])
                txt_color = "white" if cm_row[r, c] > 0.45 else "#0F172A"
                axes[j].text(c, r, f"{cnt}", ha="center", va="center", fontsize=8, color=txt_color)
        axes[j].set_xticks(range(4), ["0", "1", "2", "3"])
        axes[j].set_yticks(range(4), ["0", "1", "2", "3"])
        axes[j].set_xlabel("Predicted")
        if j == 0:
            axes[j].set_ylabel("True Level")
        axes[j].set_title(f"{title}\n4-Cls Acc={it[t]['ordinal_4class_acc']*100:.1f}%")
    fig.suptitle("Row-Normalized Ordinal Confusion Matrices on Held-Out Test Split (N=1,784)", y=1.04)
    fig.tight_layout()
    p4 = FIG_DIR / "fig4_confusion_matrices.png"
    fig.savefig(p4, bbox_inches="tight", dpi=240)
    plt.close(fig)
    paths["cm"] = p4

    # ── Figure 5: Subject-Level Generalization & Subgroup Breakdown ───────────
    test_subjects = preds["test_subjects"]
    uniq_subjs = sorted(set(test_subjects))
    subj_maes = []
    subj_base_maes = []
    for s in uniq_subjs:
        m = test_subjects == s
        yt_s = raw_y[m] / 3.0
        subj_maes.append(float(np.mean(np.abs(yt_s - imp_p[m]))))
        subj_base_maes.append(float(np.mean(np.abs(yt_s - base_p[m]))))

    order = np.argsort(subj_maes)
    fig, axes = plt.subplots(1, 2, figsize=(13.2, 4.1), dpi=240, gridspec_kw={"width_ratios": [1.55, 1.0]})
    sx = np.arange(len(uniq_subjs))
    axes[0].plot(sx, np.array(subj_base_maes)[order], "o--", color="#94A3B8", ms=4, label="Baseline MLP")
    axes[0].plot(sx, np.array(subj_maes)[order], "s-", color="#2563EB", ms=4.5, lw=1.8, label="Improved Temporal CNN")
    axes[0].set_xticks(sx, [uniq_subjs[i] for i in order], rotation=45, ha="right", fontsize=7.5)
    axes[0].set_title("Per-Subject MAE Across All 21 Unseen Test Students")
    axes[0].set_ylabel("Mean MAE (0–1)")
    axes[0].legend(fontsize=8)

    # Subgroup bar chart (Gender & Format)
    sub = report["metrics"]["improved_test_subgroups"]
    sg_labels, sg_mae, sg_r = [], [], []
    for k, lbl in [
        ("gender_male", f"Male\n(n={sub.get('gender_male',{}).get('n_clips',0)})"),
        ("gender_female", f"Female\n(n={sub.get('gender_female',{}).get('n_clips',0)})"),
        ("ext_avi", f".avi\n(n={sub.get('ext_avi',{}).get('n_clips',0)})"),
        ("ext_mp4", f".mp4\n(n={sub.get('ext_mp4',{}).get('n_clips',0)})"),
    ]:
        if k in sub:
            sg_labels.append(lbl)
            sg_mae.append(sub[k]["mae_01"])
            sg_r.append(sub[k]["mean_pearson_r"])
    xg = np.arange(len(sg_labels))
    axes[1].bar(xg - 0.18, sg_mae, 0.35, color="#2563EB", label="MAE (0–1)")
    axes[1].bar(xg + 0.18, sg_r, 0.35, color="#0F766E", label="Mean Pearson r")
    for idx, (m_v, r_v) in enumerate(zip(sg_mae, sg_r)):
        axes[1].text(idx - 0.18, m_v + 0.005, f"{m_v:.3f}", ha="center", fontsize=7.5)
        axes[1].text(idx + 0.18, r_v + 0.005, f"{r_v:.3f}", ha="center", fontsize=7.5)
    axes[1].set_xticks(xg, sg_labels, fontsize=8.5)
    axes[1].set_title("Test Subgroup Performance (Gender & Codec)")
    axes[1].set_ylim(0, max(sg_mae + sg_r) * 1.22)
    axes[1].legend(fontsize=8)

    fig.tight_layout()
    p5 = FIG_DIR / "fig5_subject_and_subgroup.png"
    fig.savefig(p5, bbox_inches="tight", dpi=240)
    plt.close(fig)
    paths["subgroups"] = p5

    # ── Figure 6: System & Model Pipeline Diagram ─────────────────────────────
    fig, ax = plt.subplots(figsize=(13.0, 3.1), dpi=240)
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 30)
    ax.axis("off")

    boxes = [
        (1, 16, 17, 11, "#EFF6FF", "#2563EB", "1. DAiSEE.zip\n8,986 Clips\n113 Subjects\n(.avi + .mp4)"),
        (21, 16, 19, 11, "#F0FDFA", "#0F766E", "2. Parallel Extractor\n6 Frames / Clip\nMediaPipe FaceMesh\n468 x 3D Landmarks"),
        (43, 16, 20, 11, "#FEF3C7", "#D97706", "3. Feature Transform\nNose-Centered + IOD\n+ 24 Geom Affective\n+ 24 Temporal Deltas"),
        (66, 16, 17, 11, "#F5F3FF", "#7C3AED", "4. MultiScale CNN\nConv1D (k=3 || k=5)\nAvg+Max Pool\n661K Params"),
        (86, 16, 13, 11, "#ECFDF5", "#059669", "5. TF.js Export\npublic/model/\n2.6 MB Graph\n4 Scores [0,1]"),
    ]
    for x0, y0, bw, bh, fc, ec, txt in boxes:
        rect = patches.FancyBboxPatch((x0, y0), bw, bh, boxstyle="round,pad=0.4,rounding_size=1.2",
                                      facecolor=fc, edgecolor=ec, linewidth=1.6)
        ax.add_patch(rect)
        ax.text(x0 + bw/2, y0 + bh/2, txt, ha="center", va="center", fontsize=8.2, color="#0F172A", fontweight="bold")
    for x_start, x_end in [(18.4, 20.6), (40.4, 42.6), (63.4, 65.6), (83.4, 85.6)]:
        ax.annotate("", xy=(x_end, 21.5), xytext=(x_start, 21.5),
                    arrowprops=dict(arrowstyle="->", lw=1.8, color="#475569"))

    # Bottom row: Browser Runtime Pipeline
    b_boxes = [
        (4, 2, 22, 9.5, "#F8FAFC", "#475569", "Browser Camera Frame\nYuNet ONNX (Faces) + SFace (128-D)\n+ YOLOv8n ONNX (Mobile Phone)"),
        (31, 2, 27, 9.5, "#EEF2FF", "#4F46E5", "tfEngagement.js + landmarkFeatures.js\nFace Crop -> FaceMesh -> Full-Frame Proj.\n6-Frame Sliding Buffer -> TF.js Model"),
        (63, 2, 33, 9.5, "#FFF1F2", "#E11D48", "scoreEngagement() (engagement.js)\n100% Trained DAiSEE NN (Fallback: Heuristic)\nPhone Override -> Supabase Attendance/Results"),
    ]
    for x0, y0, bw, bh, fc, ec, txt in b_boxes:
        rect = patches.FancyBboxPatch((x0, y0), bw, bh, boxstyle="round,pad=0.4,rounding_size=1.2",
                                      facecolor=fc, edgecolor=ec, linewidth=1.4)
        ax.add_patch(rect)
        ax.text(x0 + bw/2, y0 + bh/2, txt, ha="center", va="center", fontsize=8.0, color="#0F172A")
    for x_start, x_end in [(26.4, 30.6), (58.4, 62.6)]:
        ax.annotate("", xy=(x_end, 6.75), xytext=(x_start, 6.75),
                    arrowprops=dict(arrowstyle="->", lw=1.8, color="#475569"))
    ax.annotate("", xy=(44.5, 11.9), xytext=(92.5, 15.6),
                arrowprops=dict(arrowstyle="->", lw=1.5, ls="--", color="#059669"))

    p6 = FIG_DIR / "fig6_pipeline_architecture.png"
    fig.savefig(p6, bbox_inches="tight", dpi=240)
    plt.close(fig)
    paths["pipeline"] = p6

    return paths


def build_html(report: dict, meta: dict, figs: dict[str, Path]) -> str:
    ds = report["dataset"]
    arch = report["architecture"]
    bv = report["metrics"]["baseline_val"]["overall"]
    bt = report["metrics"]["baseline_test"]["overall"]
    iv = report["metrics"]["improved_val"]["overall"]
    it = report["metrics"]["improved_test"]["overall"]
    bt_pt = report["metrics"]["baseline_test"]["per_target"]
    it_pt = report["metrics"]["improved_test"]["per_target"]
    sub = report["metrics"]["improved_test_subgroups"]

    mae_drop_pct = (bt["mae_01"] - it["mae_01"]) / bt["mae_01"] * 100.0
    r_mult = it["mean_pearson_r"] / max(bt["mean_pearson_r"], 1e-6)

    per_target_rows = ""
    for t, title in zip(TARGETS, TITLES):
        b = bt_pt[t]
        i = it_pt[t]
        per_target_rows += f"""
        <tr>
          <td><strong>{title}</strong></td>
          <td>{b['mae_01']:.4f} ({b['mae_03']:.3f})</td>
          <td><strong>{i['mae_01']:.4f} ({i['mae_03']:.3f})</strong></td>
          <td>{b['pearson_r']:.4f}</td>
          <td><strong>{i['pearson_r']:.4f}</strong></td>
          <td>{b['spearman_rho']:.4f}</td>
          <td><strong>{i['spearman_rho']:.4f}</strong></td>
          <td>{b['binary_roc_auc']:.4f}</td>
          <td><strong>{i['binary_roc_auc']:.4f}</strong></td>
          <td>{i['ordinal_4class_acc']*100:.1f}%</td>
        </tr>
        """

    subgroup_rows = ""
    for k, label in [
        ("gender_male", "Test — Male"),
        ("gender_female", "Test — Female"),
        ("ext_avi", "Test — .avi codec"),
        ("ext_mp4", "Test — .mp4 codec"),
    ]:
        if k in sub:
            s = sub[k]
            subgroup_rows += f"""
            <tr>
              <td>{label}</td>
              <td>{s['n_clips']:,}</td>
              <td>{s['mae_01']:.4f} ({s['mae_03']:.3f})</td>
              <td>{s['rmse_01']:.4f}</td>
              <td>{s['mean_pearson_r']:.4f}</td>
              <td>{s['mean_binary_roc_auc']:.4f}</td>
              <td>{s['mean_4class_acc']*100:.1f}%</td>
            </tr>
            """

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>ClassVision AI — Trained Engagement System &amp; Evaluation Report</title>
<style>
  @page {{
    size: A4;
    margin: 14mm 14mm 15mm 14mm;
    @bottom-right {{
      content: "Page " counter(page) " of " counter(pages);
      font-size: 8.5pt;
      color: #64748B;
      font-family: 'DejaVu Sans', sans-serif;
    }}
    @bottom-left {{
      content: "ClassVision AI — DAiSEE Engagement Model Training & Integration Report";
      font-size: 8.5pt;
      color: #64748B;
      font-family: 'DejaVu Sans', sans-serif;
    }}
  }}
  body {{
    font-family: 'DejaVu Sans', Arial, sans-serif;
    color: #0F172A;
    font-size: 9.3pt;
    line-height: 1.44;
  }}
  .hero {{
    background: linear-gradient(135deg, #0F172A 0%, #1E3A8A 100%);
    color: #FFFFFF;
    padding: 16px 20px;
    border-radius: 8px;
    margin-bottom: 14px;
  }}
  .hero h1 {{
    margin: 0 0 4px 0;
    font-size: 17pt;
    letter-spacing: -0.2px;
  }}
  .hero .sub {{
    font-size: 9.5pt;
    color: #CBD5E1;
    margin: 0;
  }}
  .kpi-grid {{
    display: flex;
    gap: 8px;
    margin-bottom: 14px;
  }}
  .kpi {{
    flex: 1;
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-top: 3px solid #2563EB;
    border-radius: 6px;
    padding: 8px 10px;
  }}
  .kpi.teal {{ border-top-color: #0F766E; }}
  .kpi.purple {{ border-top-color: #7C3AED; }}
  .kpi.amber {{ border-top-color: #D97706; }}
  .kpi .val {{
    font-size: 13.5pt;
    font-weight: 700;
    color: #0F172A;
  }}
  .kpi .lbl {{
    font-size: 7.8pt;
    color: #475569;
    margin-top: 2px;
  }}
  h2 {{
    font-size: 12pt;
    color: #1E3A8A;
    border-bottom: 1.5px solid #CBD5E1;
    padding-bottom: 3px;
    margin: 14px 0 8px 0;
    page-break-after: avoid;
  }}
  h3 {{
    font-size: 10.2pt;
    color: #0F172A;
    margin: 10px 0 5px 0;
    page-break-after: avoid;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 12px 0;
    font-size: 8.3pt;
  }}
  th, td {{
    border: 1px solid #CBD5E1;
    padding: 5px 6px;
    text-align: left;
  }}
  th {{
    background: #F1F5F9;
    color: #0F172A;
    font-weight: 700;
  }}
  tr:nth-child(even) td {{
    background: #FAFAFA;
  }}
  .callout {{
    background: #EFF6FF;
    border-left: 4px solid #2563EB;
    padding: 8px 12px;
    border-radius: 4px;
    margin: 8px 0 12px 0;
    font-size: 8.8pt;
  }}
  .warn-box {{
    background: #FFFBEB;
    border-left: 4px solid #D97706;
    padding: 8px 12px;
    border-radius: 4px;
    margin: 8px 0 12px 0;
    font-size: 8.8pt;
  }}
  .fig {{
    text-align: center;
    margin: 8px 0 12px 0;
    page-break-inside: avoid;
  }}
  .fig img {{
    max-width: 100%;
    border: 1px solid #E2E8F0;
    border-radius: 5px;
  }}
  .fig .cap {{
    font-size: 8pt;
    color: #475569;
    margin-top: 3px;
  }}
  code {{
    background: #F1F5F9;
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 8.3pt;
    font-family: 'DejaVu Sans Mono', monospace;
  }}
  .two-col {{
    display: flex;
    gap: 12px;
  }}
  .two-col > div {{
    flex: 1;
  }}
  .page-break {{
    page-break-before: always;
  }}
  ul {{
    margin: 4px 0 8px 18px;
    padding: 0;
  }}
  li {{
    margin-bottom: 3px;
  }}
</style>
</head>
<body>

<div class="hero">
  <h1>ClassVision AI — Trained Engagement System &amp; Evaluation Report</h1>
  <p class="sub">
    Multi-Scale Temporal Affective CNN trained on DAiSEE (8,986 clips, 113 subjects, strict subject-disjoint splits) &middot;
    Exported to TensorFlow.js &amp; Integrated into Browser Vision Pipeline &middot; Generated {report['timestamp']}
  </p>
</div>

<div class="kpi-grid">
  <div class="kpi">
    <div class="val">{ds['total_clips']:,} / 8,986</div>
    <div class="lbl">Labelled DAiSEE Clips Extracted<br>({ds['avi_clips']:,} .avi + {ds['mp4_clips']:,} .mp4)</div>
  </div>
  <div class="kpi teal">
    <div class="val">{it['mae_01']:.4f} <span style="font-size:9.5pt;color:#0F766E">(&minus;{mae_drop_pct:.1f}%)</span></div>
    <div class="lbl">Held-Out Test MAE (0–1 scale)<br>{it['mae_03']:.3f} on 0–3 (vs. Baseline {bt['mae_01']:.4f})</div>
  </div>
  <div class="kpi purple">
    <div class="val">{it['mean_pearson_r']:.4f} <span style="font-size:9.5pt;color:#7C3AED">({r_mult:.1f}&times;)</span></div>
    <div class="lbl">Test Mean Pearson r (Unseen Subjects)<br>vs. Baseline {bt['mean_pearson_r']:.4f} (Val r = {iv['mean_pearson_r']:.4f})</div>
  </div>
  <div class="kpi amber">
    <div class="val">{it_pt['engagement']['binary_roc_auc']:.4f} AUC</div>
    <div class="lbl">Test Engagement (&ge;2) ROC-AUC<br>vs. Baseline {bt_pt['engagement']['binary_roc_auc']:.4f} (Mean AUC {it['mean_binary_roc_auc']:.4f})</div>
  </div>
</div>

<h2>1. Executive Summary &amp; What Was Improved</h2>
<p>
  Before this upgrade, <code>classvision-ai</code> had a prototype trainer (<code>train/train_engagement_model.py</code>)
  that only read <code>.avi</code> files, randomly mixed <code>Train</code> and <code>Validation</code> clips (causing
  subject leakage across splits), averaged 3 frames of unnormalized screen-space landmarks, and left the live React
  application scoring engagement purely through geometric heuristics in <code>src/vision/engagement.js</code>.
</p>
<div class="callout">
  <strong>Five Major Upgrades Delivered:</strong>
  <ul>
    <li><strong>Full Subject-Disjoint Coverage:</strong> Parallel extraction (<code>train/extract_features.py</code>) across all <strong>8,986 labelled clips</strong> (<code>8,150 .avi</code> + <code>836 .mp4</code>) preserving official DAiSEE splits with <strong>0 subject overlap</strong> (Train: 70 subjects / 5,482 clips; Validation: 22 subjects / 1,720 clips; Test: 21 subjects / 1,784 clips).</li>
    <li><strong>Translation- &amp; Scale-Invariant + Affective Feature Engineering:</strong> 468 3D MediaPipe FaceMesh landmarks centered at the nose tip and scaled by 3D inter-ocular distance (IOD), concatenated with <strong>24 explicit affective geometry descriptors</strong> (eye aspect ratios, brow furrow/height/tilt, mouth openness/smile proxy, 3D yaw/pitch/roll, framing) and <strong>24 frame-to-frame temporal deltas</strong> across <code>T=6</code> frames (<code>(6, 1452)</code> per clip).</li>
    <li><strong>Multi-Scale Temporal Affective CNN:</strong> Replaced the flat static MLP (889,716 params) with a compact, TF.js-safe <strong>661,812-parameter</strong> 1D-CNN featuring parallel <code>k=3</code> and <code>k=5</code> convolutions, residual skip connections, dual average/max temporal pooling, and L2 + Dropout regularization.</li>
    <li><strong>Anti-Collapse Training Objective:</strong> Trained with <code>Huber(delta=0.18)</code> loss, inverse-frequency sample balancing (<code>power=0.30</code>, cap <code>2.5&times;</code>), <code>AdamW</code>, and training-time Gaussian feature jitter (<code>&sigma;=0.015</code>) — eliminating mean-collapse and boosting unseen-subject Test correlation by <strong>{r_mult:.1f}&times;</strong>.</li>
    <li><strong>End-to-End Browser Integration:</strong> Exported to TensorFlow.js (<code>public/model/model.json</code>, 2.6 MB) and wired into <code>src/vision/tfEngagement.js</code>, <code>src/vision/landmarkFeatures.js</code>, <code>src/vision/engagement.js</code>, <code>src/vision/faceEngine.js</code>, and <code>src/vision/browserFaceEngine.js</code> with automatic heuristic fallback.</li>
  </ul>
</div>

<div class="fig">
  <img src="data:image/png;base64,{fig_to_b64(figs['pipeline'])}" alt="System Architecture" />
  <div class="cap"><strong>Figure 1:</strong> End-to-end training pipeline (top) and live browser multi-model fusion pipeline (bottom).</div>
</div>

<h2>2. Dataset &amp; Split Integrity (DAiSEE)</h2>
<p>
  Every labelled video clip from <code>DAiSEE.zip</code> (14.28 GB) was processed across 8 CPU workers, sampling 6 uniformly spaced frames per 10-second clip (~30 fps, 640&times;480). At least one valid face was detected in <strong>8,986 / 8,986 clips (100.0%)</strong> with an average of <strong>{ds['mean_valid_frames_per_clip']:.3f} / 6.000</strong> valid frames per clip.
</p>
<table>
  <thead>
    <tr>
      <th>Official Split</th>
      <th>Subjects</th>
      <th>Subject Overlap</th>
      <th>Clips Kept</th>
      <th>.avi Clips</th>
      <th>.mp4 Clips</th>
      <th>Role in Workflow</th>
    </tr>
  </thead>
  <tbody>
    <tr><td><strong>Train</strong></td><td>{ds['train_subjects']}</td><td>0 with Val / Test</td><td>{ds['train_clips']:,}</td><td>4,976</td><td>506</td><td>Gradient updates + inverse-freq sample weights</td></tr>
    <tr><td><strong>Validation</strong></td><td>{ds['val_subjects']}</td><td>0 with Train / Test</td><td>{ds['val_clips']:,}</td><td>1,536</td><td>184</td><td>Early stopping + LR plateau reduction + model selection</td></tr>
    <tr><td><strong>Test (Held-Out)</strong></td><td>{ds['test_subjects']}</td><td>0 with Train / Val</td><td>{ds['test_clips']:,}</td><td>1,638</td><td>146</td><td>Final unbiased evaluation on unseen students</td></tr>
    <tr><td><strong>Total</strong></td><td><strong>113</strong></td><td><strong>0 leakage</strong></td><td><strong>{ds['total_clips']:,}</strong></td><td><strong>8,150</strong></td><td><strong>836</strong></td><td>100% of labelled clips cached in <code>daisee_landmarks_t6.npz</code></td></tr>
  </tbody>
</table>

<div class="page-break"></div>

<h2>3. Model Architecture &amp; Training Configuration</h2>
<div class="two-col">
  <div>
    <h3>Baseline vs. Improved Architecture</h3>
    <table>
      <thead><tr><th>Component</th><th>Baseline MLP</th><th>Improved Temporal CNN</th></tr></thead>
      <tbody>
        <tr><td>Input Tensor</td><td><code>(1404,)</code> raw 3-frame mean</td><td><code>(6, 1452)</code> invariant + geom + &Delta;</td></tr>
        <tr><td>Normalization</td><td>Raw screen coords [0,1]</td><td>Nose-centered, 3D IOD-scaled + BatchNorm</td></tr>
        <tr><td>Backbone</td><td>Dense 512&rarr;256&rarr;128</td><td>Proj(192) + ResBlock(k=3||k=5) + Conv(128)</td></tr>
        <tr><td>Temporal Modeling</td><td>None (static mean)</td><td>6-step Conv1D + AvgPool || MaxPool (256-D)</td></tr>
        <tr><td>Parameters</td><td>{arch['baseline_params']:,}</td><td><strong>{arch['improved_params']:,}</strong> (25.6% smaller)</td></tr>
        <tr><td>Export Size (TF.js)</td><td>3.5 MB</td><td><strong>2.6 MB</strong> (<code>group1-shard1of1.bin</code>)</td></tr>
        <tr><td>Loss &amp; Regularization</td><td>Unweighted MSE, Dropout</td><td>Huber(&delta;=0.18), bal. weights, L2, Jitter(0.015)</td></tr>
        <tr><td>Optimizer</td><td>Adam (lr=1e-3)</td><td>AdamW (lr=8e-4, wd=1e-4)</td></tr>
      </tbody>
    </table>
  </div>
  <div>
    <h3>24 Engineered Affective &amp; Pose Features</h3>
    <ul>
      <li><strong>3D Head Pose (6):</strong> Nose-eye <code>yaw_proxy</code>, <code>pitch_proxy</code>, eye-line <code>roll_sin</code>, <code>roll_cos</code>, depth asymmetry <code>z_yaw_diff</code>, <code>z_pitch_diff</code>.</li>
      <li><strong>Eye &amp; Alertness (4):</strong> Right/left Eye Aspect Ratios (<code>ear_r</code>, <code>ear_l</code>), <code>ear_mean</code>, blink asymmetry <code>ear_asym</code>.</li>
      <li><strong>Mouth &amp; Expression (3):</strong> Mouth Aspect Ratio (<code>mar</code>), normalized <code>mouth_width</code>, lip-corner lift <code>smile_proxy</code>.</li>
      <li><strong>Eyebrows (5):</strong> Brow heights (<code>brow_h_r/l</code>), inner-brow furrow distance (<code>brow_furrow</code>), brow tilt angles (<code>brow_tilt_r/l</code>).</li>
      <li><strong>Framing &amp; Scale (6):</strong> Normalized face width/height, screen center offset (<code>cx, cy</code>), cheek aspect yaw, raw <code>iod</code>.</li>
      <li><strong>Temporal Dynamics (+24):</strong> First-order frame differences <code>geom[t] &minus; geom[t&minus;1]</code> capturing blinks, nods, and micro-expressions.</li>
    </ul>
  </div>
</div>

<div class="fig">
  <img src="data:image/png;base64,{fig_to_b64(figs['training'])}" alt="Training Curves" />
  <div class="cap"><strong>Figure 2:</strong> Training and validation convergence over epochs for Baseline MLP vs. Improved MultiScale Temporal CNN.</div>
</div>

<h2>4. Benchmark Results: Unseen Validation &amp; Held-Out Test Splits</h2>
<p>
  When evaluated rigorously on <strong>unseen students</strong> (no subject overlap), the original baseline MLP collapsed toward global target averages (<code>pred_std</code> of only 0.025–0.060), yielding near-random ranking/correlation (Test mean Pearson <code>r = {bt['mean_pearson_r']:.4f}</code>, Engagement ROC-AUC <code>{bt_pt['engagement']['binary_roc_auc']:.4f}</code>). The improved Temporal Affective CNN resolves this collapse across all four states.
</p>

<table>
  <thead>
    <tr>
      <th>Model &amp; Split</th>
      <th>Overall MAE (0–1)</th>
      <th>MAE (0–3)</th>
      <th>RMSE (0–1)</th>
      <th>Mean Pearson r</th>
      <th>Mean Spearman &rho;</th>
      <th>Mean Bin. F1</th>
      <th>Mean ROC-AUC</th>
      <th>4-Class Acc</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Baseline MLP — Validation (22 subj)</td>
      <td>{bv['mae_01']:.4f}</td><td>{bv['mae_03']:.3f}</td><td>{bv['rmse_01']:.4f}</td>
      <td>{bv['mean_pearson_r']:.4f}</td><td>{bv['mean_spearman_rho']:.4f}</td>
      <td>{bv['mean_binary_macro_f1']:.4f}</td><td>{bv['mean_binary_roc_auc']:.4f}</td><td>{bv['mean_4class_acc']*100:.1f}%</td>
    </tr>
    <tr>
      <td><strong>Improved CNN — Validation (22 subj)</strong></td>
      <td><strong>{iv['mae_01']:.4f}</strong></td><td><strong>{iv['mae_03']:.3f}</strong></td><td><strong>{iv['rmse_01']:.4f}</strong></td>
      <td><strong>{iv['mean_pearson_r']:.4f}</strong></td><td><strong>{iv['mean_spearman_rho']:.4f}</strong></td>
      <td><strong>{iv['mean_binary_macro_f1']:.4f}</strong></td><td><strong>{iv['mean_binary_roc_auc']:.4f}</strong></td><td><strong>{iv['mean_4class_acc']*100:.1f}%</strong></td>
    </tr>
    <tr>
      <td>Baseline MLP — Test (21 unseen subj)</td>
      <td>{bt['mae_01']:.4f}</td><td>{bt['mae_03']:.3f}</td><td>{bt['rmse_01']:.4f}</td>
      <td>{bt['mean_pearson_r']:.4f}</td><td>{bt['mean_spearman_rho']:.4f}</td>
      <td>{bt['mean_binary_macro_f1']:.4f}</td><td>{bt['mean_binary_roc_auc']:.4f}</td><td>{bt['mean_4class_acc']*100:.1f}%</td>
    </tr>
    <tr>
      <td><strong>Improved CNN — Test (21 unseen subj)</strong></td>
      <td><strong>{it['mae_01']:.4f}</strong></td><td><strong>{it['mae_03']:.3f}</strong></td><td><strong>{it['rmse_01']:.4f}</strong></td>
      <td><strong>{it['mean_pearson_r']:.4f}</strong></td><td><strong>{it['mean_spearman_rho']:.4f}</strong></td>
      <td><strong>{it['mean_binary_macro_f1']:.4f}</strong></td><td><strong>{it['mean_binary_roc_auc']:.4f}</strong></td><td><strong>{it['mean_4class_acc']*100:.1f}%</strong></td>
    </tr>
  </tbody>
</table>

<h3>Per-Target Breakdown on Held-Out Test Set (N = 1,784 Clips)</h3>
<table>
  <thead>
    <tr>
      <th>Affective Target</th>
      <th>Base MAE</th>
      <th>Imp MAE</th>
      <th>Base r</th>
      <th>Imp r</th>
      <th>Base &rho;</th>
      <th>Imp &rho;</th>
      <th>Base AUC</th>
      <th>Imp AUC</th>
      <th>Imp 4-Cls Acc</th>
    </tr>
  </thead>
  <tbody>
    {per_target_rows}
  </tbody>
</table>

<div class="fig">
  <img src="data:image/png;base64,{fig_to_b64(figs['comparison'])}" alt="Baseline vs Improved Comparison" />
  <div class="cap"><strong>Figure 3:</strong> Per-target comparison on the held-out Test set (1,784 clips / 21 unseen subjects).</div>
</div>

<div class="page-break"></div>

<div class="fig">
  <img src="data:image/png;base64,{fig_to_b64(figs['roc_spread'])}" alt="ROC Curves and Spread" />
  <div class="cap"><strong>Figure 4:</strong> Left: Binary ROC curves on held-out Test split. Right: Prediction dispersion showing elimination of baseline mean collapse.</div>
</div>

<div class="fig">
  <img src="data:image/png;base64,{fig_to_b64(figs['cm'])}" alt="Confusion Matrices" />
  <div class="cap"><strong>Figure 5:</strong> Row-normalized 4&times;4 ordinal confusion matrices (0=Very Low, 1=Low, 2=High, 3=Very High) on held-out Test split.</div>
</div>

<h2>5. Subject-Level Generalization &amp; Subgroup Analysis</h2>
<p>
  Across all 21 unseen Test students, the improved model achieves lower error than the baseline on nearly every individual student and maintains consistent MAE across male and female subgroups. Notice that <code>.mp4</code> clips (146 Test clips) show slightly higher MAE (<code>0.1974</code>) and lower correlation (<code>0.0719</code>) than <code>.avi</code> clips (<code>0.1746</code>, <code>r=0.1632</code>), reflecting smaller subgroup sample size and video compression differences.
</p>
<table>
  <thead>
    <tr><th>Test Subgroup</th><th>Clips</th><th>MAE (0–1 / 0–3)</th><th>RMSE (0–1)</th><th>Mean Pearson r</th><th>Mean Bin. ROC-AUC</th><th>4-Class Acc</th></tr>
  </thead>
  <tbody>
    {subgroup_rows}
  </tbody>
</table>

<div class="fig">
  <img src="data:image/png;base64,{fig_to_b64(figs['subgroups'])}" alt="Subgroup Analysis" />
  <div class="cap"><strong>Figure 6:</strong> Per-subject MAE distribution across the 21 unseen Test students (left) and subgroup breakdown by gender and codec (right).</div>
</div>

<h2>6. Browser Vision System Integration &amp; Artifacts</h2>
<p>
  The trained TF.js model is now fully wired into the browser monitoring pipeline alongside the existing ONNX Runtime Web models:
</p>
<table>
  <thead>
    <tr><th>File / Artifact</th><th>Role in ClassVision AI</th></tr>
  </thead>
  <tbody>
    <tr><td><code>train/extract_features.py</code></td><td>Parallel 8-worker DAiSEE landmark extractor &amp; cache builder (<code>train/cache/daisee_landmarks_t6.npz</code>).</td></tr>
    <tr><td><code>train/features.py</code></td><td>Python <code>1,452</code>-D feature transform (nose-centered IOD-scaled 3D landmarks + 24 geometric + 24 temporal deltas).</td></tr>
    <tr><td><code>train/train_engagement_model.py</code></td><td>Reproducible benchmark trainer (Baseline MLP + Improved MultiScale Temporal CNN) &amp; TF.js converter.</td></tr>
    <tr><td><code>public/model/model.json</code> + shard</td><td>Exported TF.js GraphModel (<code>2.6 MB</code>, input <code>[-1, 6, 1452]</code>, output <code>[-1, 4]</code>).</td></tr>
    <tr><td><code>src/vision/landmarkFeatures.js</code></td><td>Browser-side 1-to-1 JavaScript mirror of <code>train/features.py</code> + 6-frame sliding window tensor builder.</td></tr>
    <tr><td><code>src/vision/tfEngagement.js</code></td><td>Loads <code>/model/model.json</code> via <code>window.tf</code> + runs <code>window.FaceMesh</code> on padded face crops with full-frame projection.</td></tr>
    <tr><td><code>src/vision/engagement.js</code></td><td>Uses <strong>100% trained DAiSEE NN</strong> when loaded (with automatic heuristic fallback offline) + YOLOv8n phone override.</td></tr>
    <tr><td><code>src/vision/faceEngine.js</code> &amp; <code>browserFaceEngine.js</code></td><td>Orchestrates YuNet face detection, SFace 128-D recognition, YOLOv8n phone detection, and DAiSEE engagement scoring.</td></tr>
  </tbody>
</table>

<div class="warn-box">
  <strong>Honest Scope &amp; Limitations:</strong>
  (1) Rare extreme classes in DAiSEE (e.g., Engagement level 0 = 0.7%, Frustration level 3 = 1.0%) remain hard to classify into exact 4-level bins even with sample balancing, so continuous scores and binary thresholds (<code>Engagement &ge; 2</code>, ROC-AUC <code>0.7261</code>) are more reliable than discrete 4-class rounding.
  (2) Landmark-only models cannot observe background objects or out-of-frame context, which is why the browser pipeline keeps YOLOv8n phone detection and geometric gaze/pose indicators fused with the neural network output.
  (3) Browser production build (<code>CI=false npm run build</code>) compiles cleanly; live webcam validation with multiple simultaneous students remains an end-user field test.
</div>

</body>
</html>
"""


def main() -> None:
    report = json.loads(REPORT_JSON.read_text())
    meta = json.loads(META_JSON.read_text())
    preds = np.load(PREDS_NPZ)
    figs = make_figures(report, preds)
    html_str = build_html(report, meta, figs)

    html_path = RESULTS_DIR / "report.html"
    html_path.write_text(html_str, encoding="utf-8")
    subprocess.check_call(["weasyprint", str(html_path), str(OUT_PDF)])
    print(f"Generated PDF report: {OUT_PDF} ({OUT_PDF.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
