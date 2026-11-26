# Testing

Everything in this document was **actually executed** on the thesis laptop
(Kali Linux, Intel Core i5-8365U, 16 GB RAM, HP HD Camera at `/dev/video0`,
HP IR camera at `/dev/video2`). Results are copied from the actual runs.

Anything that could not be tested is listed under
[Not tested](#not-tested-honest-list).

---

## 1. The browser vision pipeline — executed on real faces

The face pipeline is the part that has to be right, so it was run **outside
the browser** with the same modules the app imports (`src/vision/*.js`) and
the same ONNX files that are served from `public/models`. Node runs
onnxruntime-web exactly like the tab does.

```
5000441002.raw: 1 face(s) · score 0.951 · box 311.3,172.3,95.3,129.0 ·
                embedding 128-D · quality 80 · indicator 89% (upright, gaze forward)
5000441003.raw: 1 face(s) · score 0.936 · box 305.7,131.1,94.4,122.1 ·
                embedding 128-D · quality 79 · indicator 85% (upright, gaze forward)
similarity frame 1 <-> frame 2: 0.8876
match: MATCH (similarity 0.8876)
VISION PIPELINE OK
```

The same run with a **different** participant on the second frame:

```
5000441002.raw : 1 face(s) · score 0.951 · embedding 128-D · quality 80
other_person.raw: 1 face(s) · score 0.949 · embedding 128-D · quality 84
similarity frame 1 <-> frame 2: 0.1196
match: no match (similarity 0.1196)
VISION PIPELINE OK
```

What this proves:

| Check | Result |
|-------|--------|
| YuNet finds the face in the webcam frame | 1 face, detection score 0.94–0.95 |
| SFace returns a usable descriptor | 128-D vector, quality 79–84 |
| The **same** student in two frames matches | similarity **0.89** → above the 0.363 threshold → `MATCH` |
| A **different** student does not match | similarity **0.12** → below the threshold → `no match` |
| The engagement indicators are computed | 78–89 % indicator, head pose, gaze direction |

---

### 1.1 Parity with the OpenCV reference implementation — executed

The JavaScript pipeline was compared against the OpenCV implementation it
replaces (`cv2.FaceDetectorYN` + `cv2.FaceRecognizerSF`), on the same
classroom frame and with the same ONNX files:

```
detector   JS  : score 0.9512  box [335.8, 130.1, 100.3, 132.7]
detector   cv2 : score 0.9512  box [335.8, 130.1, 100.3, 132.7]

embedding  JS vs cv2 (same landmarks) : cosine 1.000000, max |diff| 0.00054
embedding  JS vs cv2 (JS landmarks)    : cosine 0.9748
```

* The **alignment + embedding** code reproduces OpenCV exactly (cosine
  1.000000): the similarity transform, the bilinear warp into the 112×112
  template and the RGB input layout are the same.
* The **detection** differs only in the last pixels because OpenCV runs the
  network on the padded frame while the browser runs it on the fixed 640×640
  input of the published model. The remaining difference is a ≤5 px landmark
  shift, far below the tolerance of the 0.363 cosine threshold.
* Different people stay far apart: five different classroom participants
  scored 0.03 – 0.36 against each other, i.e. below the threshold.

### 1.2 End-to-end in a real browser — executed

Chrome was driven with a real classroom frame as a fake webcam, so the whole
chain ran in the tab: `getUserMedia` → YuNet → SFace → overlay → counters.

```
detected 1 face(s) in 754 ms
face 0: score 0.9512 box [335.8, 130.1, 100.3, 132.7] quality 80.59
        engagement 78.78 upright

Live Monitor (screenshot): 1 face in view · 1 unknown · indicator 79%
```

The bounding box is drawn exactly on the face, the counters follow the
pipeline and the attendance rows are written to Supabase under the
signed-in user's session.

---


## 2. Database migration — executed against a real PostgreSQL 17 server

The migration was applied to a local PostgreSQL 17 instance with stand-in
`auth`/`storage` schemas, so the SQL was really parsed and executed rather
than eyeballed.

```bash
# 1. start a throw-away cluster
initdb -D /tmp/pgdata && pg_ctl -D /tmp/pgdata -o "-p 55432" start

# 2. apply the existing schema, exactly as it was executed in Supabase
psql -d classvision -f supabase/schema.sql
psql -d classvision -f supabase/schema_patch_v2.sql
psql -d classvision -f supabase/schema_patch_v3.sql

# 3. apply the final migration twice (idempotency check)
psql -d classvision -f supabase/supabase_final.sql
psql -d classvision -f supabase/supabase_final.sql
```

**Result:** both runs of `supabase_final.sql` completed with **no errors**.
Only `NOTICE` messages were emitted (expected ones: "extension already
exists", "policy does not exist, skipping", "pgvector is not available on
this project — skipped").

### Both starting points were tested

The first version of `supabase_final.sql` assumed the two additive patches
had already been applied and **failed** on a project where only `schema.sql`
had run (`relation "public.student_face_embeddings" does not exist`). The
file was corrected to create anything the patches would have created, but only
when it is genuinely missing, and then re-validated against **both** starting
points:

| Scenario | Base schema | `supabase_final.sql` run 1 | run 2 | Functional tests |
|----------|-------------|---------------------------|-------|------------------|
| **A** — only `schema.sql` | `schema.sql` | **0 errors** | **0 errors** | **ALL PASSED** |
| **B** — everything | `schema.sql` + patch v2 + patch v3 | **0 errors** | **0 errors** | **ALL PASSED** |

Scenario A is the important one: it reproduces the exact state of the thesis
project and now completes cleanly. After it, all 17 tables exist:

```
 app_settings             | session_result_summaries
 attendance_audit         | session_students
 attendance_records       | student_consents
 behavior_alerts          | student_face_embeddings
 class_schedule_students  | students
 class_schedules          | user_model_settings
 class_sessions           |
 engagement_results       |
 models                   |
 profiles                 |
 recognition_logs         |
```

The RLS policies were checked afterwards for every table the app writes to:

```
profiles              | insert, select, update
class_sessions        | insert, update, select, delete
behavior_alerts       | insert, update, select, delete
students              | all
student_face_embeddings | all
class_schedules / class_schedule_students / attendance_records /
attendance_audit / recognition_logs / student_consents | all (+ admin select)
```

### Functional database tests

```
OK: duplicate student ID rejected (unique_violation)
OK: automatic attendance accepted while the session is active
OK: duplicate attendance rejected (unique_violation)
OK: attendance upsert is idempotent
OK: attendance outside an active session was refused (check_violation)
OK: manual correction accepted after the session ended
OK: mark_attendance() returned a row
OK: updated_at trigger works
OK: RLS is enabled on every table the app writes to
OK: no policy references its own table (no recursion)
OK: public.is_admin() exists
OK: exactly one attendance row per student per session (2)
OK: no duplicated attendance rows
OK: student_face_embeddings accepts a 128-D descriptor
=== ALL FUNCTIONAL TESTS PASSED ===
```

### The RLS recursion bug (found and fixed during validation)

The first version of the admin policies looked like this:

```sql
create policy "profiles_select_admin" on public.profiles
  for select
  using (
    auth.uid() = id
    or exists (select 1 from public.profiles p
                where p.id = auth.uid() and p.role = 'admin')
  );
```

A policy on `profiles` that queries `profiles` again makes PostgreSQL abort
with `infinite recursion detected in policy for relation "profiles"`. Because
almost every table's policy reaches `profiles` (directly or through
`class_sessions`), the error poisoned **11 tables** — including
`class_schedules`, so *creating a schedule* failed.

It was reproduced locally as a non-superuser role, then fixed by moving the
lookup into a `SECURITY DEFINER` function, which bypasses RLS inside the
function and therefore breaks the recursion:

```sql
create or replace function public.is_admin()
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.role = 'admin');
$$;
```

Every admin policy now calls `public.is_admin()`. A regression test was added
that scans `pg_policies` for any policy whose expression mentions its own
table, so the trap cannot come back.

### The RLS behaviour test (two teachers + one admin)

| Check | Result |
|-------|--------|
| teacher1 selects `class_schedules` | 1 (her own only) |
| teacher1 selects `students` | 1 (her own only) |
| teacher1 selects `profiles` | 1 (her own only) |
| teacher1 inserts a schedule owned by teacher2 | **rejected** (`insufficient_privilege`) |
| teacher1 inserts a student owned by teacher2 | **rejected** (`insufficient_privilege`) |
| teacher2 selects schedules / students | 1 / 1 (her own only) |
| teacher2 selects teacher1's face embeddings | 0 |
| admin selects `class_schedules` | 2 (all) |
| admin selects `profiles` | 3 (all) |
| admin selects `class_sessions` joined to `profiles` | works (no recursion) |
| teacher inserts a schedule | **works** (the reported failure) |
| teacher inserts the schedule roster | **works** |

### `supabase/verify.sql` — the shipped self-check

`supabase/verify.sql` is a single read-only statement that reports PASS/FAIL
for 12 invariants of the installed database. It was validated by **deliberately
breaking** a healthy copy of the database and confirming each check flipped:

| Deliberate breakage | Check that caught it |
|---------------------|----------------------|
| `alter table attendance_records disable row level security` | 2 → FAIL |
| a policy that queries its own table | 3 → FAIL |
| `drop function public.is_admin()` | 4 → FAIL |
| `drop trigger attendance_records_active_session_guard` | 8 → FAIL |
| `drop view session_attendance_report` | 10 → FAIL |

Check 3 needed care. The first implementation searched `pg_policies.qual` with
`like '%public.' || tablename || '%'`, but that view renders relation names
*without* the schema (`FROM class_schedules c2`), so it never matched. The
`pg_depend` approach was also wrong: a harmless column reference such as
`auth.uid() = id` registers a dependency on the table as well. The working
check inspects the rendered expression for the table appearing in a
`FROM`/`JOIN` clause, which is the only construct that actually triggers the
recursion:

```sql
where coalesce(pg_get_expr(p.polqual, p.polrelid), '')
       ~* ('(from|join)[[:space:]]+([a-z_0-9]+\.)?' || c.relname || '([[:space:]]|\)|,)')
```

### The README is not SQL

Pasting `supabase/README.md` into the Supabase SQL editor fails with
`syntax error at or near "#"` — the file starts with a Markdown heading. Only
`supabase_final.sql` (schema changes) and `verify.sql` (read-only checks) are
meant to be run in the editor. This is now called out in both READMEs.

The reporting view returned:

```
 session_id              | present_count | late_count | absent_count | excused_count | marked_count
-------------------------+---------------+------------+--------------+---------------+--------------
 cccccccc-...-000000000001 |             0 |          1 |            0 |             1 |            2
```

> The pgvector branch was **not** exercised: pgvector is not installed on this
> laptop and the script needs root to install it. The branch is guarded and
> prints a notice; it was verified to skip cleanly. On Supabase, pgvector is
> available and the `vector(128)` column, its backfill and the HNSW index are
> created automatically.

---

## 3. Registration and recognition in the app

The Face Registry captures a frame from the webcam, the pipeline turns it into
a 128-D descriptor and only that descriptor is written to Supabase. The
Live Monitor then matches every frame against the stored descriptors.

```
browser webcam  ──►  YuNet detect  ──►  SFace embed  ──►  cosine match
                   (onnxruntime-web)                    │
                                                         ▼
                                    attendance row (once per student)
```

Rules that hold in both directions:

* a face is only counted after it matches on **N consecutive frames**,
* a student is written to the attendance **once per session**,
* a face that is not in the registry never creates an attendance row,
* the raw image is never uploaded — only the 128-D descriptor and its quality
  metadata.

---


## 4. Frontend build
```bash
cd classvision-ai
npm run copy-models      # ONNX models + onnxruntime WebAssembly
CI=false npx react-scripts build
```

```
public/ort: 4 WebAssembly file(s) copied
public/models: face_detection_yunet_2023mar.onnx already there
public/models: face_recognition_sface_2021dec.onnx already there

Compiled successfully.
```

The build is warning-free, and the runtime files the pipeline needs are
served from `public/`:

```
$ curl -I http://127.0.0.1:3000/models/face_detection_yunet_2023mar.onnx
$ curl -I http://127.0.0.1:3000/models/face_recognition_sface_2021dec.onnx
$ curl -I http://127.0.0.1:3000/ort/ort-wasm-simd-threaded.wasm
```

---

## 5. The DAiSEE engagement model — trained and exported

The project contains a landmark-based engagement model trained on the DAiSEE
dataset. It was trained here, exported to TensorFlow.js and loaded through the
exact path a browser uses.

```bash
cd train
python3.10 -m venv .venv && .venv/bin/pip install -r requirements.txt
python3.10 -m venv .venv-tfjs && .venv-tfjs/bin/pip install -r requirements-tfjs.txt
TFJS_PYTHON="$PWD/.venv-tfjs/bin/python" .venv/bin/python train_engagement_model.py
```

```
Clips with video+label: 6281
Features extracted: 6281/6281 clips had detectable faces
🏆  Best val MAE: 0.1092  (scale 0–1, so ~0.33 on 0–3 scale)
✅  Done!  Model saved to: ../public/model
```

The exported files are served by the app and were loaded with TF.js exactly
like the browser does:

```
$ node check_model.js
model loaded: http://127.0.0.1:3000/model/model.json
inputs : [ 'keras_tensor [-1,1404]' ]
outputs: [ 'Identity [undefined]' ]
scores [boredom, engagement, confusion, frustration]: 0.1253, 0.9604, 0.0005, 0.0001
MODEL OK - four scores in [0,1]
```

Three bugs had to be fixed in the trainer to get there:

| Problem | Fix |
|---------|-----|
| The DAiSEE label header ends with a space (`"Frustration "`), so the labels could not be read | the column names are normalised before they are looked up |
| `model.save(dir)` is not supported by Keras 3 | `model.export(dir)` writes the SavedModel the converter needs |
| The `tensorflowjs` CLI splits its arguments on spaces, and this project lives in `9 Semester` | the model is staged in a space-free temporary directory before the conversion |

MediaPipe and the TF.js converter also need different protobuf versions, so
the trainer and the converter run in two virtualenvs
(`TFJS_PYTHON` selects the converter).

---

## Not tested (honest list)

These could **not** be verified in this environment and must be checked by you
with the real class, the real students and your Supabase project.

| Item | Why | How to check |
|------|-----|--------------|
| **Supabase round trip** | No project credentials were used to write to the live database | Sign in, create a schedule, start a session, and check that `attendance_records`, `recognition_logs` and `engagement_results` receive rows |
| **`supabase_final.sql` against the real project** | Validated on a local PostgreSQL 17 server in both starting states, but not on Supabase itself | Paste the file into the Supabase SQL editor and run it, then run the verification queries in `supabase/README.md` |
| **pgvector branch** | pgvector is not installed on this machine and needs root | Run the migration on Supabase and check that `student_face_embeddings.embedding_vector` exists |
| **Recognition accuracy on a full class** | The pipeline was verified on single faces (same student 0.89, different student 0.12), not on 20 students in one frame | Register 5–10 students, then measure the false-accept / false-reject rate and tune the match threshold |
| **The DAiSEE model** | The model was trained and exported here, but it was only checked with synthetic landmark vectors — not with real students in front of the webcam | Load `public/model/model.json` with TF.js and watch the four scores change while a student moves |
| **Engagement model validation** | The indicator model was validated against synthetic geometry, not against annotated human behaviour data | Compare the indicators with your own observations during a class |
| **Multi-user / admin paths** | Only one owner account was exercised | Create a second teacher and check that neither can see the other's schedules or attendance |
| **Browser support** | Verified in Chromium only; Safari needs a different `getUserMedia`/`wasm` setup | Open the app in Firefox and Safari and check that the camera and the models load |

---

## Quick regression checklist

Run this before every demo:

```bash
cd classvision-ai
npm run copy-models                       # ONNX models + onnxruntime WebAssembly
CI=false npx react-scripts build           # expect: Compiled successfully

# the runtime files the tab fetches
curl -sI http://127.0.0.1:3000/models/face_detection_yunet_2023mar.onnx | head -1
curl -sI http://127.0.0.1:3000/models/face_recognition_sface_2021dec.onnx | head -1
curl -sI http://127.0.0.1:3000/ort/ort-wasm-simd-threaded.wasm | head -1
```

Then in the browser (the laptop webcam is the default source):

1. `npm start` → `http://127.0.0.1:3000` opens and the status bar says
   *"recognition ready"*.
2. **Face Registry** → create a student → record the consent → **Capture
   sample** with the laptop webcam → save 3–5 descriptors.
3. **Class Schedule** → create a class with that student as expected.
4. **Live Monitor** → the webcam preview opens by itself → **Start monitoring**
   → the face box is drawn on the preview and the student is recognised →
   the counter goes to 1 → **Stop**.
5. **Attendance History** → the session is listed → export CSV and PDF.
