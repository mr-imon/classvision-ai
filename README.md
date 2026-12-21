# ClassVision AI — Classroom Attention & Engagement Analysis

**Thesis project:** Computer Vision-Based Classroom Attention and Engagement
Analysis.

A teacher schedules a class, starts live monitoring, students are recognised
automatically, attendance is counted **once per student per session**, and
classroom engagement is analysed in real time.

Everything runs **in the browser tab**: the webcam, the face detection and the
face recognition. There is no server process to start.

---

## 🚀 Quick Start

> **Requires:** Node.js 18+ and npm. No Python, no camera driver work, no
> backend to install.

```bash
cd classvision-ai
npm install
cp .env.example .env.local     # add the Supabase keys
npm run copy-models            # ONNX face models + onnxruntime WebAssembly
npm start                      # → http://localhost:3000
```

`npm run copy-models` copies the onnxruntime WebAssembly binaries into
`public/ort` and fetches the YuNet/SFace ONNX models into `public/models`
(both are committed, so it is a no-op on a fresh clone).

**Database (one time, in the Supabase SQL editor):** paste
`supabase/supabase_final.sql` and run it, then paste `supabase/verify.sql`
and run it — it reports PASS/FAIL per check.

> Only `.sql` files go into the SQL editor. `README.md` files are
> documentation — pasting one produces a syntax error on the `#` heading.

Then, in the app:

1. **Face Registry** → create a student → record the informed consent →
   capture 3–5 face samples **with the laptop webcam** (the browser opens it;
   no phone camera, bridge software or device configuration is needed).
2. **Class Schedule** → create a class, pick the expected students.
3. **Live Monitor** → the class is pre-selected → the laptop webcam is already
   the default source → **Start monitoring**.
4. The webcam frames are recognised live: boxes are drawn on the preview and
   a registered student is counted as **present** (once per student).
5. **Stop** → the report is stored; **Attendance History** exports CSV/PDF.

---

## 📷 Where the pipeline runs

| What | Where it runs | Notes |
|------|---------------|-------|
| Camera | the browser (`getUserMedia`) | any webcam, no driver work |
| Face detection + recognition | the browser (YuNet + SFace ONNX, WebAssembly) | `src/vision`, models in `public/models` |
| Engagement indicators | the browser (`src/vision/engagement.js`) | transparent weighted sum of observable indicators |
| Attendance + reports | Supabase | written with the signed-in user's session (RLS) |

Consequences of running in the browser:

* **No server to start.** There is no `uvicorn`, no port 8000 and no
  "cannot reach the camera backend" error.
* **The camera is only opened by the browser**, so the "one process per V4L2
  device" conflict does not exist.
* **Frames never leave the machine.** Only the 128-D descriptor and the
  attendance rows are written to Supabase — the images stay in the tab.

---

## 📁 Project Structure

```
src/
├── App.js                        # Root app with state-based routing
├── index.js                      # React entry point
├── index.css                     # Global design system (tokens, layout, components)
│
├── lib/
│   └── supabase.js               # Supabase client (anon key only)
│
├── hooks/
│   ├── useFaceEngine.js          # Loads YuNet + SFace (onnxruntime-web)
│   └── useLiveRecognition.js     # Tracking, matching, attendance writing
│
├── vision/                       # ★ The computer-vision pipeline (browser)
│   ├── browserFaceEngine.js      #   model loading + inference session
│   ├── detector.js               #   YuNet detection + NMS
│   ├── faceEngine.js             #   detect → embed → match
│   ├── recognizer.js             #   SFace alignment + 128-D embedding
│   ├── engagement.js             #   observable indicators + weighted score
│   ├── imageOps.js               #   frame helpers (grayscale, blur, brightness)
│   └── runtime.js                #   shared runtime helpers
│
├── services/
│   ├── authService.js            # Supabase auth
│   ├── faceService.js            # Face descriptors (Supabase)
│   ├── scheduleService.js        # Class schedules + expected roster
│   ├── sessionService.js         # Class sessions (live counterpart of a schedule)
│   ├── attendanceService.js      # Attendance records, audit trail, recognition logs
│   ├── consentService.js         # Informed biometric consent
│   ├── studentService.js         # Students
│   ├── resultsService.js         # Engagement results & summaries
│   ├── alertService.js           # Behaviour alerts
│   ├── settingsService.js        # Per-user settings
│   ├── modelService.js           # Model registry
│   └── profileService.js         # Profile editing
│
├── components/
│   ├── Sidebar.js                # Navigation sidebar
│   ├── Topbar.js                 # Top bar with live clock
│   ├── MetricCard.js             # KPI metric card
│   ├── EngagementGauge.js        # SVG circular gauge
│   ├── EngagementChart.js        # Area chart (accepts real or simulated data)
│   ├── CameraFeed.js             # Webcam preview + frame source (both screens)
│   ├── RecognitionOverlay.js     # Bounding boxes, identity and indicators
│   ├── ToggleSwitch.js           # One pill switch (never two controls)
│   ├── AttendanceCounters.js     # Present / absent / late / unknown counters
│   ├── AttendanceTable.js        # Roster with manual correction + audit trail
│   ├── ScheduleCard.js           # One row of the timetable
│   ├── ScheduleForm.js           # Create / edit a class schedule
│   └── AlertFeed.js              # Behaviour alert list
│
└── pages/
    ├── Dashboard.js              # Teacher overview (real data)
    ├── ClassSchedule.js          # Timetable + start a live session
    ├── LiveMonitor.js            # Live monitoring: detection, recognition, attendance
    ├── FaceRegistry.js           # Registration, consent, recognition
    ├── AttendanceHistory.js      # Per-session attendance + CSV/PDF export
    ├── StudentAnalytics.js       # Per-student breakdown
    ├── EngagementReport.js       # Session reports with charts and exports
    ├── AlertCenter.js            # Behavioural alerts (persisted acknowledgements)
    ├── Settings.js               # CV / engagement / alerts / privacy / biometrics
    ├── Profile.js                # Account and teacher profile
    └── AdminPanel.js             # Admin panel

public/
├── models/                       # ★ YuNet + SFace ONNX (served to the browser)
├── ort/                          # ★ onnxruntime-web WebAssembly binaries
└── model/                        # Trained DAiSEE engagement model (TF.js)

scripts/
└── copy-models.js                # Fetches the ONNX models + copies the WASM

train/                            # Training of the DAiSEE engagement model
├── train_engagement_model.py     # MediaPipe landmarks → TF.js graph model
├── requirements.txt              # Training environment (TensorFlow + MediaPipe)
├── requirements-tfjs.txt         # Conversion environment (TensorFlow.js)
└── README.md                     # How to train and export it

supabase/
├── schema.sql                    # Base schema (already executed)
├── schema_patch_v2.sql           # Admin read policies (optional — final.sql covers them)
├── schema_patch_v3.sql           # student_face_embeddings (optional — final.sql covers it)
├── supabase_final.sql            # ★ Final migration for the complete implementation
└── verify.sql                    # ★ Read-only PASS/FAIL checks for the installed database

docs/
└── TESTING.md                    # What was tested and how to repeat it
```

---

## 🧠 System Architecture (Thesis)

```
 ┌────────────────────── Browser tab (React) ──────────────────────┐
 │                                                                  │
 │  💻 Laptop webcam  ← getUserMedia                               │
 │        │                                                         │
 │        ▼                                                         │
 │  ┌───────────────────────────────────────────────────────────┐  │
 │  │  Vision pipeline (onnxruntime-web, WebAssembly)           │  │
 │  │                                                          │  │
 │  │  frame → YuNet detect → SFace embed → cosine match        │  │
 │  │         → track (nearest centre)                          │  │
 │  │         → confirm after N consecutive matching frames      │  │
 │  │         → mark attendance ONCE per student per session     │  │
 │  │         → compute observable engagement indicators         │  │
 │  └───────────────────────────┬───────────────────────────────┘  │
 │                              │                                   │
 │  ┌───────────────────────────▼───────────────────────────────┐  │
 │  │  React dashboard                                         │  │
 │  │  live overlay · counters · roster · charts · reports     │  │
 │  └───────────────────────────┬───────────────────────────────┘  │
 └──────────────────────────────┼───────────────────────────────────┘
                               │  signed-in session (RLS)
                               ▼
 ┌─────────────────────────────────────────────────────────────────┐
 │  Supabase (PostgreSQL)                                          │
 │  students · class_schedules · class_sessions                    │
 │  student_face_embeddings · attendance_records · engagement_results│
 └─────────────────────────────────────────────────────────────────┘
```

**Two independent pipelines, deliberately not mixed:**

| Task | What it uses | Output |
|------|--------------|--------|
| **Identity** (who is this?) | YuNet + SFace, cosine similarity against the stored descriptors | student id, name, similarity, bounding box |
| **Engagement** (what is observable?) | the transparent indicator model (`src/vision/engagement.js`) | observable indicators + weighted indicator score |

An engagement score is never used to identify a student, and an identity match
never produces an engagement claim.

---

## 🎯 Features

| Feature | Description |
|---------|-------------|
| **Dashboard** | Real KPIs, live attendance counters, engagement timeline, upcoming classes, alert feed |
| **Class Schedule** | Create/edit/delete classes, expected-student roster, upcoming/previous lists, start a live session |
| **Live Monitor** | Live monitoring from the **laptop webcam**: face detection, recognition overlay, attendance counters, start/stop |
| **Face Registry** | Informed consent, multi-sample capture **from the laptop webcam**, quality validation, snapshot recognition, edit/delete |
| **Attendance History** | Per-session roster, present/absent/late/excused, manual correction with an audit trail, CSV + PDF export |
| **Engagement Report** | Session / students / behaviours / summary tabs from the real data, with exports |
| **Student Analytics** | Per-student indicator profile and radar chart |
| **Alert Center** | Persisted behaviour alerts with acknowledgement |
| **Settings** | CV, engagement, alerts, privacy, biometric-data management |

---

## 🔬 Engagement indicators — what the numbers mean

The pipeline computes a **transparent weighted sum of observable indicators**
(`src/vision/engagement.js`):

| Indicator | How it is measured | Weight |
|-----------|--------------------|--------|
| Head orientation | Roll from the eye line; yaw/pitch proxies from the five YuNet landmarks | 0.35 |
| Gaze | Horizontal brightness centroid of the eye band in the SFace-aligned crop | 0.30 |
| Framing quality | Face box area relative to the frame | 0.20 |
| Eye openness | Vertical spread of dark pixels in the eye band | 0.15 |

The weights are constants in `src/vision/engagement.js`, so a thesis reader can
recompute any score by hand.

> **These are measurements of what the camera saw, not statements about a
> student's mind.** The interface says "head turned away" and "gaze
> off-centre" — never "this student is bored". The model source
> (`heuristic-v1`) is stored on every record so a report can always state
> which model produced a number.

---

## 🧠 The engagement model (DAiSEE → TF.js)

The project also contains a **landmark-based engagement model** trained on the
[DAiSEE dataset](https://people.iith.ac.in/vineethnb/resources/daisee/index.html):
MediaPipe FaceMesh produces the 468 landmarks, the model turns them into the
four scores *boredom · engagement · confusion · frustration*. It is exported
to TensorFlow.js under `public/model/` and can be loaded in the browser.

```bash
cd train
python3.10 -m venv .venv && .venv/bin/pip install -r requirements.txt
python3.10 -m venv .venv-tfjs && .venv-tfjs/bin/pip install -r requirements-tfjs.txt
TFJS_PYTHON="$PWD/.venv-tfjs/bin/python" .venv/bin/python train_engagement_model.py
```

See [train/README.md](train/README.md) for the details (and for the
two-virtualenv split the converter needs).

---

## 📦 Dependencies

| Package | Purpose |
|---------|---------|
| `react` `react-dom` | UI framework |
| `react-scripts` | CRA build tooling (the project was **not** migrated to Vite) |
| `recharts` | Charts (AreaChart, BarChart, RadarChart, PieChart) |
| `@supabase/supabase-js` | Auth + database (anon key only) |
| `onnxruntime-web` | YuNet + SFace inference in the browser (WebAssembly) |
| TensorFlow.js | The trained DAiSEE model (optional, `public/model`) |
| TensorFlow + MediaPipe | Only to *train* that model (`train/`) |

---

## 🔒 Security & privacy

- The browser never receives a Supabase **service-role** key. All writes go
  through the signed-in user's session and are scoped by RLS.
- There is **no backend** that could see the frames: the camera, the
  detection and the recognition all happen in the tab.
- Raw face images are **never** uploaded. Only a 128-D SFace descriptor plus
  quality metadata is stored.
- A biometric **consent record** is required before any descriptor can be
  stored; withdrawing it deletes the descriptors.
- Automatic attendance is refused by the database when the session is not
  running (`attendance_records_active_session_guard`).

---

## 📚 Documentation

- [train/README.md](train/README.md) — training and exporting the DAiSEE model
- [docs/TESTING.md](docs/TESTING.md) — tests that were run, expected results, limitations
- [supabase/README.md](supabase/README.md) — schema order and the final migration

**Known limits:** face-recognition accuracy on real students has not been
measured with a full class yet; the `0.363` threshold is the OpenCV SFace
reference value. See [docs/TESTING.md](docs/TESTING.md) for the full list.

---

## 🎓 Thesis Info

- **Topic:** Computer Vision-Based Classroom Attention and Engagement Analysis
- **Goal:** Help teachers understand classroom engagement without manual monitoring
- **Stack:** React (frontend) · ONNX Runtime Web (recognition) · TensorFlow.js (trained model) · PostgreSQL/Supabase (storage)
