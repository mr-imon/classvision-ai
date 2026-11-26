# Supabase database (ClassVision AI)

## 1) Project

- Project ref: `wnzhdurevvhbvgooerjk`
- URL: `https://wnzhdurevvhbvgooerjk.supabase.co`

## 2) Schema order

| # | File | State | Contents |
|---|------|-------|----------|
| 1 | [`schema.sql`](./schema.sql) | **already executed** | profiles, models, settings, class_sessions, students, session_students, engagement_results, session_result_summaries, behavior_alerts, RLS, storage bucket, view |
| 2 | [`schema_patch_v2.sql`](./schema_patch_v2.sql) | *optional* | admin read/write policies |
| 3 | [`schema_patch_v3.sql`](./schema_patch_v3.sql) | *optional* | `student_face_embeddings` + owner-only RLS |
| 4 | [`supabase_final.sql`](./supabase_final.sql) | **run this now** | everything the finished implementation needs on top of 1–3 |

> **You do not have to run patches 2 and 3.** `supabase_final.sql` creates
> anything they would have created, but only when it is genuinely missing, so
> it works on a project where only `schema.sql` was applied. It was validated
> against **both** situations (schema.sql only, and schema.sql + both
> patches) and is safe to run more than once.

### Step 4 — the final migration

Open **Supabase Dashboard → SQL Editor → New query**, paste the whole of
[`supabase_final.sql`](./supabase_final.sql) and click **Run**.

It is a single, idempotent migration. It can be run more than once; the
second run only prints `NOTICE` messages.

> If the editor reports an error, the whole file was rolled back (Supabase
> runs the query in one transaction). Fix the cause and run it again.

#### What `supabase_final.sql` adds

| Object | Purpose |
|--------|---------|
| `student_face_embeddings` | the biometric descriptor table — **created only if patch v3 was never applied** |
| `students.class_section` | the class / section a student belongs to |
| `students_owner_external_id_uniq` | unique student ID per teacher — duplicate registrations are rejected by Postgres |
| `class_schedules` | the timetable: course, section, date, start/end time, late threshold |
| `class_schedule_students` | the expected students of a schedule |
| `class_sessions.schedule_id` | links a live session back to its schedule |
| `class_sessions.camera_ids` | the cameras that were active |
| `class_sessions.late_threshold_seconds` | grace period before a student counts as late |
| `class_sessions.final_report` | the report generated when the session ended |
| `attendance_records` | **one row per student per session** (`UNIQUE (session_id, student_id)`) |
| `attendance_audit` | the immutable trail of every manual correction |
| `recognition_logs` | what the recogniser saw, with the observable indicators |
| `student_consents` | informed, revocable consent for biometric processing |
| `student_face_embeddings.embedding_vector` | optional pgvector column (guarded) |
| `enforce_active_session_attendance()` | trigger: automatic attendance is refused unless the session is `active` |
| `mark_attendance()` | idempotent writer that also refuses an inactive session |
| `session_attendance_report` | reporting view (respects RLS) |
| RLS + grants | owner-scoped for every new table, plus admin read access |
| admin policies for `profiles` / `class_sessions` / `behavior_alerts` / `models` | applied only if patch v2 was never run |
| `public.is_admin()` | `SECURITY DEFINER` helper that breaks the RLS recursion trap — a policy on `profiles` may not query `profiles` again |

> **Why `is_admin()` exists:** a policy that reads its own table makes
> PostgreSQL abort with `infinite recursion detected in policy for relation
> "profiles"`. The admin check therefore lives in a `SECURITY DEFINER`
> function, which bypasses RLS inside the function body. Never inline
> `exists (select … from public.profiles …)` into a policy on `profiles`.

### Verify afterwards

Run [`verify.sql`](./verify.sql) in the Supabase SQL Editor. It is a **single
read-only statement** that returns one row per check with a `PASS` / `FAIL`
verdict.

```
                  check_name                   | result | status |                            detail
-----------------------------------------------+--------+--------+--------------------------------------------------------------
 1. All required tables exist                  | PASS   | ✓      | expected 17 tables
 2. RLS enabled on every writable table        | PASS   | ✓      | expected 12 tables with RLS on
 3. No self-referencing RLS policy (recursion) | PASS   | ✓      | a policy querying its own table breaks every read
 4. public.is_admin() helper exists            | PASS   | ✓      | SECURITY DEFINER helper that breaks the recursion trap
 5. No duplicated attendance rows              | PASS   | ✓      | UNIQUE (session_id, student_id) must hold
 6. Unique student ID index present            | PASS   | ✓      | duplicate registrations are rejected by Postgres
 7. updated_at triggers present                | PASS   | ✓      | every mutable table keeps its updated_at current
 8. Active-session attendance guard present    | PASS   | ✓      | automatic attendance is refused unless the session is active
 9. public.mark_attendance() exists            | PASS   | ✓      | idempotent attendance writer
 10. session_attendance_report view exists     | PASS   | ✓      | per-session attendance summary
 11. Schedule time-order constraint present    | PASS   | ✓      | end_time must be after start_time
 12. Grants to the authenticated role          | PASS   | ✓      | the React client writes with the user's own session
```

> **Do not paste a `.md` file into the SQL editor.** This README is
> documentation, not SQL — a Markdown heading (`# Supabase database …`) is a
> syntax error. The only files to run are `supabase_final.sql` (changes the
> schema) and `verify.sql` (reads it and reports).

### Individual queries

If you prefer to run the checks one at a time, these are the queries from
`verify.sql`, split out.

```sql
-- 1. All required tables exist (expect 17)
select count(*) from information_schema.tables
 where table_schema = 'public'
   and table_name in (
     'profiles', 'models', 'user_model_settings', 'app_settings',
     'class_sessions', 'students', 'session_students',
     'engagement_results', 'session_result_summaries', 'behavior_alerts',
     'student_face_embeddings',
     'class_schedules', 'class_schedule_students',
     'attendance_records', 'attendance_audit',
     'recognition_logs', 'student_consents');

-- 2. RLS enabled on every writable table (expect 12)
select count(*) from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relrowsecurity
   and c.relname in (
     'students', 'class_sessions', 'session_students',
     'engagement_results', 'behavior_alerts', 'student_face_embeddings',
     'class_schedules', 'class_schedule_students',
     'attendance_records', 'attendance_audit',
     'recognition_logs', 'student_consents');

-- 3. No self-referencing RLS policy (must return 0 rows)
select p.polname as policy, c.relname as on_table
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
 where coalesce(pg_get_expr(p.polqual, p.polrelid), '')
        ~* ('(from|join)[[:space:]]+([a-z_0-9]+\.)?' || c.relname || '([[:space:]]|\)|,)')
    or coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
        ~* ('(from|join)[[:space:]]+([a-z_0-9]+\.)?' || c.relname || '([[:space:]]|\)|,)');

-- 5. No duplicated attendance rows (must return 0 rows)
select session_id, student_id, count(*)
  from public.attendance_records
 group by session_id, student_id
having count(*) > 1;

-- 6. The duplicate-student-ID guard exists
select indexname from pg_indexes
 where tablename = 'students'
   and indexname = 'students_owner_external_id_uniq';
```

## 3) Frontend environment

The app reads:

- `REACT_APP_SUPABASE_URL`
- `REACT_APP_SUPABASE_ANON_KEY`

A local `.env.local` has been created for this workspace. For CRA, restart the
dev server after env changes:

```bash
npm install
npm start
```

## 4) Auth note (important)

Most tables use RLS (`auth.uid()`). The frontend services in `src/services/`
call `supabase.auth.*` and expect an authenticated user. If you want to test
without the login UI, you can:

- create a user in **Supabase Dashboard → Authentication → Users**, or
- temporarily adjust RLS policies for development (not recommended).

Every table is scoped to `owner_id = auth.uid()`, so one teacher can never see
another teacher's schedules, attendance or biometric descriptors.

## 5) Storage (optional, for avatars)

`profileService.uploadAvatar()` uploads to a bucket named `avatars`. The bucket
is created by `schema.sql`; if it is missing, create it in
**Dashboard → Storage**:

- Bucket name: `avatars`
- Public: optional (or use signed URLs; the service uses `getPublicUrl`).

## 6) Application modules

- `src/lib/supabase.js` — Supabase client
- `src/services/authService.js` — auth
- `src/services/profileService.js` — profile editing
- `src/services/settingsService.js` — app/model-related settings
- `src/services/modelService.js` — model registry + model change
- `src/services/scheduleService.js` — class schedules + expected roster
- `src/services/sessionService.js` — class sessions
- `src/services/attendanceService.js` — attendance, audit trail, recognition logs
- `src/services/consentService.js` — biometric consent + deletion
- `src/services/studentService.js` — students/roster
- `src/services/faceService.js` — face registration + recognition
- `src/services/resultsService.js` — engagement results & summaries
- `src/services/alertService.js` — behaviour alerts

## 7) Security

- Do not commit real keys to public repos. `.env.local` is gitignored.
- **Never** put the Supabase **service-role** key in the React `.env`. The
  browser writes every row through the user's own session and the RLS policies
  above.
- There is no server process: the camera, the detection and the recognition all
  run in the browser tab, so no other component holds credentials at all.
- Biometric descriptors are sensitive: they are owner-only, never uploaded as
  images, and can be deleted per student (withdraw consent) or in bulk
  (**Settings → Biometric Data**).
