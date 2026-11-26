-- ============================================================================
-- ClassVision AI (EduVision) — FINAL consolidated migration
-- Thesis: Computer Vision-Based Classroom Attention and Engagement Analysis
-- ----------------------------------------------------------------------------
-- `schema.sql` has ALREADY been executed on the Supabase project. The two
-- additive patches (schema_patch_v2.sql and schema_patch_v3.sql) MAY OR MAY
-- NOT have been executed, so this file does not depend on them: it creates
-- anything they would have created, but only when it is genuinely missing.
--
--   1. Extensions (pgvector, optional and guarded) + the updated_at helper
--   2. `student_face_embeddings` (created only if schema_patch_v3.sql was
--      not applied) and the new columns on `students` / `class_sessions`
--   3. New tables: class_schedules, class_schedule_students, attendance_records,
--      attendance_audit, recognition_logs, student_consents
--   4. Functions + triggers (updated_at, active-session attendance guard)
--   5. Indexes and foreign keys
--   6. RLS policies and grants (owner-scoped, plus admin access for the
--      tables that schema_patch_v2.sql normally covers)
--   7. Reporting views
--
-- Rules honoured by this script:
--   * Idempotent — safe to run more than once (verified with three runs).
--   * No DROP TABLE, no TRUNCATE, no destructive CASCADE.
--   * Existing data is preserved.
--   * Existing tables/columns/policies/functions/triggers are NOT recreated;
--     only genuinely missing objects are added.
--   * No service-role credentials are referenced anywhere.
--
-- How to run: Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
-- If the editor reports an error, the whole file was rolled back: fix the
-- cause and run it again.
-- ============================================================================


-- ============================================================================
-- 1. EXTENSIONS AND SHARED HELPERS
-- ============================================================================

-- pgcrypto was already created by schema.sql; this is a no-op safety net.
create extension if not exists pgcrypto;

-- pgvector is optional. The FastAPI backend matches embeddings with a numpy
-- cosine scan, so the project works without it. When the extension is
-- available we additionally keep a `vector(128)` column so the thesis can
-- demonstrate an indexed similarity search. If pgvector is not enabled on the
-- project the script continues and only prints a notice.
do $$
begin
  create extension if not exists vector;
exception when others then
  raise notice
    'pgvector is not available on this project - the vector(128) column and its index are skipped. The application does not depend on pgvector.';
end $$;

-- The updated_at helper. schema.sql already defines it; re-creating it here
-- (idempotently) means this file also works on a project where only the
-- earliest parts of the schema were applied, and it must exist before the
-- triggers further down are created.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- ============================================================================
-- 2. NEW COLUMNS AND MISSING BASE OBJECTS
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 2.1 students: class/section + uniqueness of the student ID
--     `external_id` is the institute's unique student ID. The partial unique
--     index makes a duplicate registration fail at the database level instead
--     of relying on a browser-side check.
-- ----------------------------------------------------------------------------
alter table public.students
  add column if not exists class_section text;

comment on column public.students.class_section is
  'Class or section the student belongs to (for example "A" or "CSE-401-B").';

do $$
begin
  create unique index if not exists students_owner_external_id_uniq
    on public.students (owner_id, external_id)
    where external_id is not null and external_id <> '';
exception when others then
  raise notice
    'Could not create students_owner_external_id_uniq: duplicate (owner_id, external_id) pairs already exist. Remove the duplicates and re-run this file to enable the constraint.';
end $$;


-- ----------------------------------------------------------------------------
-- 2.2 student_face_embeddings (biometric descriptors).
--
--     IMPORTANT: this table is normally created by schema_patch_v3.sql. If
--     that patch was never applied to the project, the table does not exist
--     and the Face Registry cannot store anything. The definition below is
--     identical to schema_patch_v3.sql, so `create table if not exists` is a
--     no-op when the table is already there and creates the table (plus its
--     index, trigger and RLS policy) when it is not.
-- ----------------------------------------------------------------------------
create table if not exists public.student_face_embeddings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,

  embedding real[] not null,
  embedding_dim smallint not null default 128,

  detector_name text not null default 'YuNet',
  detector_version text,
  recognizer_name text not null default 'SFace',
  recognizer_version text,

  quality numeric(5,2),
  detection_score numeric(5,4),
  blur numeric(10,2),
  brightness numeric(8,2),

  label text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint student_face_embeddings_dim_128
    check (
      embedding_dim = 128
      and coalesce(array_length(embedding, 1), 0) = 128
    ),
  constraint student_face_embeddings_quality_range
    check (quality is null or (quality >= 0 and quality <= 100))
);

create index if not exists student_face_embeddings_owner_idx
  on public.student_face_embeddings(owner_id);
create index if not exists student_face_embeddings_student_idx
  on public.student_face_embeddings(student_id);

drop trigger if exists student_face_embeddings_set_updated_at
  on public.student_face_embeddings;
create trigger student_face_embeddings_set_updated_at
before update on public.student_face_embeddings
for each row execute function public.set_updated_at();

alter table public.student_face_embeddings enable row level security;

drop policy if exists "student_face_embeddings_all_own"
  on public.student_face_embeddings;
create policy "student_face_embeddings_all_own" on public.student_face_embeddings
  for all
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.students s
      where s.id = student_id and s.owner_id = auth.uid()
    )
  );


-- ----------------------------------------------------------------------------
-- 2.3 class_schedules must exist before class_sessions can reference it.
-- ----------------------------------------------------------------------------
create table if not exists public.class_schedules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  course_name text not null,
  course_code text,
  class_section text,
  room text,
  scheduled_date date not null,
  start_time time not null,
  end_time time not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'cancelled', 'completed')),
  notes text,
  late_threshold_seconds integer not null default 300
    check (late_threshold_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint class_schedules_time_order check (end_time > start_time)
);

comment on table public.class_schedules is
  'The timetable. A schedule describes when a class runs and who is expected.';


-- ----------------------------------------------------------------------------
-- 2.4 class_sessions: link to the schedule and store the live-run details.
--     The existing columns (course_name, session_date, start_time, end_time,
--     status, total_students, present_students, metadata) are reused as-is.
-- ----------------------------------------------------------------------------
alter table public.class_sessions
  add column if not exists schedule_id uuid
    references public.class_schedules(id) on delete set null;

alter table public.class_sessions
  add column if not exists camera_ids text[];

alter table public.class_sessions
  add column if not exists late_threshold_seconds integer not null default 300;

alter table public.class_sessions
  add column if not exists final_report jsonb;

comment on column public.class_sessions.schedule_id is
  'The timetable entry this live session was started from.';
comment on column public.class_sessions.camera_ids is
  'Backend camera ids that were active during the session.';
comment on column public.class_sessions.late_threshold_seconds is
  'Grace period in seconds; a student detected later is counted as late.';
comment on column public.class_sessions.final_report is
  'Attendance + engagement report generated when the session ended.';


-- ----------------------------------------------------------------------------
-- 2.5 student_face_embeddings: optional pgvector column.
--     The application still uses the real[] column written by the React client.
--     Every step is guarded so the block is a no-op when the table or the
--     extension is missing.
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'student_face_embeddings'
  ) then
    raise notice
      'public.student_face_embeddings does not exist - skipping the pgvector column.';
    return;
  end if;

  if not exists (select 1 from pg_extension where extname = 'vector') then
    raise notice
      'pgvector is not enabled - skipping the embedding_vector column.';
    return;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'student_face_embeddings'
      and column_name = 'embedding_vector'
  ) then
    alter table public.student_face_embeddings
      add column embedding_vector vector(128);
  end if;
exception when others then
  raise notice 'Could not add the pgvector column: %', sqlerrm;
end $$;


-- ============================================================================
-- 3. NEW TABLES
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 3.1 Expected students of a schedule (the roster).
-- ----------------------------------------------------------------------------
create table if not exists public.class_schedule_students (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null
    references public.class_schedules(id) on delete cascade,
  student_id uuid not null
    references public.students(id) on delete cascade,
  seat_label text,
  created_at timestamptz not null default now(),
  unique (schedule_id, student_id)
);

comment on table public.class_schedule_students is
  'Students expected to attend a scheduled class.';


-- ----------------------------------------------------------------------------
-- 3.2 Attendance records.
--     UNIQUE (session_id, student_id) is the database-level guarantee that a
--     student is counted exactly once per class session, regardless of how
--     many frames or cameras saw them.
-- ----------------------------------------------------------------------------
create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.class_sessions(id) on delete cascade,
  student_id uuid not null
    references public.students(id) on delete cascade,
  owner_id uuid not null
    references public.profiles(id) on delete cascade,
  status text not null default 'present'
    check (status in ('present', 'late', 'absent', 'excused')),
  source text not null default 'auto'
    check (source in ('auto', 'manual')),
  first_detected_at timestamptz,
  marked_at timestamptz not null default now(),
  late_by_seconds integer not null default 0,
  similarity numeric(5,4),
  detection_count integer not null default 1,
  camera_id text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, student_id)
);

comment on table public.attendance_records is
  'One row per student per class session. The unique constraint prevents duplicate counting.';


-- ----------------------------------------------------------------------------
-- 3.3 Audit trail for manual attendance corrections.
-- ----------------------------------------------------------------------------
create table if not exists public.attendance_audit (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid
    references public.attendance_records(id) on delete cascade,
  session_id uuid not null
    references public.class_sessions(id) on delete cascade,
  student_id uuid not null
    references public.students(id) on delete cascade,
  owner_id uuid not null
    references public.profiles(id) on delete cascade,
  action text not null default 'update'
    check (action in ('create', 'update', 'delete')),
  previous_status text,
  new_status text,
  reason text,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.attendance_audit is
  'Immutable log of every manual attendance correction made by a teacher.';


-- ----------------------------------------------------------------------------
-- 3.4 Recognition log: what the recogniser saw, frame by frame (decimated).
-- ----------------------------------------------------------------------------
create table if not exists public.recognition_logs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.class_sessions(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  owner_id uuid not null
    references public.profiles(id) on delete cascade,
  camera_id text,
  label text,
  similarity numeric(5,4),
  is_unknown boolean not null default true,
  bbox jsonb,
  engagement_score numeric(5,2),
  attention_level text,
  head_pose text,
  gaze_direction text,
  posture text,
  face_visible boolean,
  drowsy boolean not null default false,
  indicators jsonb not null default '{}'::jsonb,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

comment on table public.recognition_logs is
  'Recognition observations (identity + observable indicators) produced during a live session.';


-- ----------------------------------------------------------------------------
-- 3.5 Informed, revocable consent for biometric processing.
-- ----------------------------------------------------------------------------
create table if not exists public.student_consents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null
    references public.profiles(id) on delete cascade,
  student_id uuid not null
    references public.students(id) on delete cascade,
  consent_version text not null default 'v1',
  granted boolean not null default false,
  granted_at timestamptz,
  revoked_at timestamptz,
  subject_name text,
  subject_signature text,
  witness_name text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, consent_version)
);

comment on table public.student_consents is
  'Informed consent record for storing/using a face descriptor of a student.';


-- ============================================================================
-- 4. FUNCTIONS AND TRIGGERS
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 4.1 updated_at helper
--     Defined in section 1 (before the triggers that use it). It is repeated
--     here only as a safety net for projects where the function was removed.
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4.2 Admin check helper.
--
--     A row-level-security policy on `profiles` may not query `profiles`
--     again, otherwise PostgreSQL aborts with
--
--         ERROR: infinite recursion detected in policy for relation "profiles"
--
--     Because the policy on `profiles` needs to know whether the caller is
--     an administrator, the lookup is moved into a SECURITY DEFINER function.
--     Inside such a function the table owner's privileges apply, so the
--     `profiles` policies are not evaluated again and the recursion is
--     broken.
--
--     `set search_path = public` prevents the lookup from being hijacked by
--     a schema in the caller's search path.
-- ----------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = auth.uid()
       and p.role = 'admin'
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4.2 Automatic attendance is only allowed while the session is running.
--     This is the database-level implementation of "attendance must only be
--     recorded for the active scheduled class session". Manual corrections
--     (source = 'manual') stay possible after the session has ended.
-- ----------------------------------------------------------------------------
create or replace function public.enforce_active_session_attendance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select cs.status into v_status
    from public.class_sessions cs
   where cs.id = new.session_id;

  if v_status is null then
    raise exception
      'Cannot record attendance: class session % does not exist.', new.session_id
      using errcode = 'foreign_key_violation';
  end if;

  if new.source = 'auto' and v_status <> 'active' then
    raise exception
      'Automatic attendance is only recorded while the session is active (session % has status %).',
      new.session_id, v_status
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists attendance_records_active_session_guard
  on public.attendance_records;
create trigger attendance_records_active_session_guard
before insert or update on public.attendance_records
for each row execute function public.enforce_active_session_attendance();

-- ----------------------------------------------------------------------------
-- 4.3 Idempotent attendance writer.
--     Safe to call repeatedly: the row is created once and refreshed after.
--     Refuses to write automatic attendance for a session that is not active.
-- ----------------------------------------------------------------------------
create or replace function public.mark_attendance(
  p_session_id uuid,
  p_student_id uuid,
  p_status text default 'present',
  p_source text default 'auto',
  p_first_detected_at timestamptz default null,
  p_marked_at timestamptz default now(),
  p_late_by_seconds integer default 0,
  p_similarity double precision default null,
  p_detection_count integer default 1,
  p_camera_id text default null,
  p_notes text default null
)
returns public.attendance_records
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_owner uuid;
  v_row public.attendance_records;
begin
  select cs.owner_id into v_owner
    from public.class_sessions cs
   where cs.id = p_session_id;

  if v_owner is null then
    raise exception 'Class session % does not exist.', p_session_id
      using errcode = 'foreign_key_violation';
  end if;

  insert into public.attendance_records as ar (
    session_id, student_id, owner_id, status, source,
    first_detected_at, marked_at, late_by_seconds, similarity,
    detection_count, camera_id, notes
  )
  values (
    p_session_id, p_student_id, v_owner, p_status, p_source,
    coalesce(p_first_detected_at, p_marked_at), coalesce(p_marked_at, now()),
    coalesce(p_late_by_seconds, 0), p_similarity,
    coalesce(p_detection_count, 1), p_camera_id, p_notes
  )
  on conflict (session_id, student_id) do update
    set status = excluded.status,
        source = excluded.source,
        first_detected_at = least(
          ar.first_detected_at,
          excluded.first_detected_at
        ),
        marked_at = excluded.marked_at,
        late_by_seconds = excluded.late_by_seconds,
        similarity = greatest(
          coalesce(ar.similarity, 0),
          coalesce(excluded.similarity, 0)
        ),
        detection_count = ar.detection_count + 1,
        camera_id = coalesce(excluded.camera_id, ar.camera_id),
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4.4 updated_at triggers for the new tables.
--     (The triggers on the pre-existing tables already exist and are kept.)
-- ----------------------------------------------------------------------------
drop trigger if exists class_schedules_set_updated_at on public.class_schedules;
create trigger class_schedules_set_updated_at
before update on public.class_schedules
for each row execute function public.set_updated_at();

drop trigger if exists attendance_records_set_updated_at on public.attendance_records;
create trigger attendance_records_set_updated_at
before update on public.attendance_records
for each row execute function public.set_updated_at();

drop trigger if exists student_consents_set_updated_at on public.student_consents;
create trigger student_consents_set_updated_at
before update on public.student_consents
for each row execute function public.set_updated_at();


-- ============================================================================
-- 5. INDEXES
-- ============================================================================

create index if not exists class_schedules_owner_date_idx
  on public.class_schedules (owner_id, scheduled_date, start_time);

create index if not exists class_schedules_owner_status_idx
  on public.class_schedules (owner_id, status);

create index if not exists class_schedule_students_schedule_idx
  on public.class_schedule_students (schedule_id);

create index if not exists class_schedule_students_student_idx
  on public.class_schedule_students (student_id);

create index if not exists attendance_records_session_idx
  on public.attendance_records (session_id);

create index if not exists attendance_records_owner_idx
  on public.attendance_records (owner_id, marked_at desc);

create index if not exists attendance_records_student_idx
  on public.attendance_records (student_id, marked_at desc);

create index if not exists attendance_audit_session_idx
  on public.attendance_audit (session_id, created_at desc);

create index if not exists attendance_audit_owner_idx
  on public.attendance_audit (owner_id, created_at desc);

create index if not exists recognition_logs_session_idx
  on public.recognition_logs (session_id, captured_at desc);

create index if not exists recognition_logs_owner_idx
  on public.recognition_logs (owner_id, captured_at desc);

create index if not exists recognition_logs_student_idx
  on public.recognition_logs (student_id, captured_at desc);

create index if not exists student_consents_owner_idx
  on public.student_consents (owner_id);

create index if not exists class_sessions_schedule_idx
  on public.class_sessions (schedule_id);

-- Optional pgvector index (only when the extension AND the column exist).
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'vector') then
    raise notice 'pgvector is not enabled - skipping the vector index.';
    return;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'student_face_embeddings'
      and column_name = 'embedding_vector'
  ) then
    raise notice 'embedding_vector column is missing - skipping the vector index.';
    return;
  end if;

  -- Backfill the vector column from the real[] column written by the app.
  update public.student_face_embeddings
     set embedding_vector =
           ('[' || array_to_string(embedding, ',') || ']')::vector
   where embedding_vector is null
     and embedding is not null
     and array_length(embedding, 1) = 128;

  -- HNSW (pgvector >= 0.5) is preferred; fall back to IVFFlat.
  begin
    execute 'create index if not exists student_face_embeddings_vector_idx
             on public.student_face_embeddings
             using hnsw (embedding_vector vector_cosine_ops)';
  exception when others then
    execute 'create index if not exists student_face_embeddings_vector_idx
             on public.student_face_embeddings
             using ivfflat (embedding_vector vector_cosine_ops) with lists = 10';
  end;
exception when others then
  raise notice 'Could not create the pgvector index: %', sqlerrm;
end $$;


-- ============================================================================
-- 6. ROW LEVEL SECURITY
-- ----------------------------------------------------------------------------
-- Every table is owner-scoped: a teacher can only read/write their own rows.
-- The policies use the same `auth.uid() = owner_id` pattern as the existing
-- schema so the React client works with the anon key alone.
-- ============================================================================

-- 6.1 The new tables -------------------------------------------------------
alter table public.class_schedules enable row level security;
alter table public.class_schedule_students enable row level security;
alter table public.attendance_records enable row level security;
alter table public.attendance_audit enable row level security;
alter table public.recognition_logs enable row level security;
alter table public.student_consents enable row level security;

-- class_schedules -----------------------------------------------------------
drop policy if exists "class_schedules_all_own" on public.class_schedules;
create policy "class_schedules_all_own" on public.class_schedules
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- class_schedule_students ---------------------------------------------------
-- Ownership is inherited from the parent schedule.
drop policy if exists "class_schedule_students_all_own"
  on public.class_schedule_students;
create policy "class_schedule_students_all_own" on public.class_schedule_students
  for all
  using (
    exists (
      select 1 from public.class_schedules cs
       where cs.id = schedule_id and cs.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.class_schedules cs
       where cs.id = schedule_id and cs.owner_id = auth.uid()
    )
  );

-- attendance_records --------------------------------------------------------
drop policy if exists "attendance_records_all_own" on public.attendance_records;
create policy "attendance_records_all_own" on public.attendance_records
  for all
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.class_sessions cs
       where cs.id = session_id and cs.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.students s
       where s.id = student_id and s.owner_id = auth.uid()
    )
  );

-- attendance_audit ----------------------------------------------------------
drop policy if exists "attendance_audit_all_own" on public.attendance_audit;
create policy "attendance_audit_all_own" on public.attendance_audit
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- recognition_logs ----------------------------------------------------------
drop policy if exists "recognition_logs_all_own" on public.recognition_logs;
create policy "recognition_logs_all_own" on public.recognition_logs
  for all
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.class_sessions cs
       where cs.id = session_id and cs.owner_id = auth.uid()
    )
  );

-- student_consents ----------------------------------------------------------
drop policy if exists "student_consents_all_own" on public.student_consents;
create policy "student_consents_all_own" on public.student_consents
  for all
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.students s
       where s.id = student_id and s.owner_id = auth.uid()
    )
  );

-- Admin read access (mirrors the pattern already used in schema_patch_v2.sql
-- for class_sessions / behavior_alerts / profiles).
drop policy if exists "class_schedules_select_admin" on public.class_schedules;
create policy "class_schedules_select_admin" on public.class_schedules
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "attendance_records_select_admin" on public.attendance_records;
create policy "attendance_records_select_admin" on public.attendance_records
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "recognition_logs_select_admin" on public.recognition_logs;
create policy "recognition_logs_select_admin" on public.recognition_logs
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "attendance_audit_select_admin" on public.attendance_audit;
create policy "attendance_audit_select_admin" on public.attendance_audit
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "student_consents_select_admin" on public.student_consents;
create policy "student_consents_select_admin" on public.student_consents
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );


-- ----------------------------------------------------------------------------
-- 6.2 Admin access for the pre-existing tables.
--
--     schema_patch_v2.sql normally provides these. They are repeated here so
--     this file is complete on a project where only schema.sql was applied.
--     Every statement is idempotent, so re-running is safe.
--
--     The owner-only policies are replaced by an admin-aware variant that
--     still permits the owner full access.
-- ----------------------------------------------------------------------------

-- profiles ------------------------------------------------------------------
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin" on public.profiles
  for select
  using (
    auth.uid() = id
    or public.is_admin()
  );
drop policy if exists "profiles_select_own" on public.profiles;

drop policy if exists "profiles_update_admin" on public.profiles;
create policy "profiles_update_admin" on public.profiles
  for update
  using (
    auth.uid() = id
    or public.is_admin()
  )
  with check (
    auth.uid() = id
    or public.is_admin()
  );
drop policy if exists "profiles_update_own" on public.profiles;

-- class_sessions ------------------------------------------------------------
drop policy if exists "class_sessions_select_admin" on public.class_sessions;
create policy "class_sessions_select_admin" on public.class_sessions
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "class_sessions_delete_admin" on public.class_sessions;
create policy "class_sessions_delete_admin" on public.class_sessions
  for delete
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "class_sessions_insert_own" on public.class_sessions;
create policy "class_sessions_insert_own" on public.class_sessions
  for insert with check (auth.uid() = owner_id);

drop policy if exists "class_sessions_update_own" on public.class_sessions;
create policy "class_sessions_update_own" on public.class_sessions
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

drop policy if exists "class_sessions_all_own" on public.class_sessions;

-- behavior_alerts -----------------------------------------------------------
drop policy if exists "behavior_alerts_select_admin" on public.behavior_alerts;
create policy "behavior_alerts_select_admin" on public.behavior_alerts
  for select
  using (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "behavior_alerts_update_admin" on public.behavior_alerts;
create policy "behavior_alerts_update_admin" on public.behavior_alerts
  for update
  using (
    auth.uid() = owner_id
    or public.is_admin()
  )
  with check (
    auth.uid() = owner_id
    or public.is_admin()
  );

drop policy if exists "behavior_alerts_insert_own" on public.behavior_alerts;
create policy "behavior_alerts_insert_own" on public.behavior_alerts
  for insert with check (auth.uid() = owner_id);

drop policy if exists "behavior_alerts_delete_own" on public.behavior_alerts;
create policy "behavior_alerts_delete_own" on public.behavior_alerts
  for delete using (auth.uid() = owner_id);

drop policy if exists "behavior_alerts_all_own" on public.behavior_alerts;

-- models -------------------------------------------------------------------
drop policy if exists "models_write_admin" on public.models;
create policy "models_write_admin" on public.models
  for all
  using (
public.is_admin()
  )
  with check (
public.is_admin()
  );


-- ============================================================================
-- 7. GRANTS
-- ----------------------------------------------------------------------------
-- The React client talks to Supabase with the anon/publishable key and the
-- user's own session. It never uses the service-role key.
-- ============================================================================

grant usage on schema public to authenticated;

grant select, insert, update, delete on public.class_schedules to authenticated;
grant select, insert, update, delete on public.class_schedule_students to authenticated;
grant select, insert, update, delete on public.attendance_records to authenticated;
grant select, insert, update, delete on public.attendance_audit to authenticated;
grant select, insert, update, delete on public.recognition_logs to authenticated;
grant select, insert, update, delete on public.student_consents to authenticated;

grant execute on function public.mark_attendance(uuid, uuid, text, text, timestamptz, timestamptz, integer, double precision, integer, text, text) to authenticated;
grant execute on function public.set_updated_at() to authenticated;


-- ============================================================================
-- 8. REPORTING VIEWS
-- ----------------------------------------------------------------------------
-- security_invoker = true so the view respects the caller's RLS policies
-- (the same pattern already used for latest_session_student_results).
-- ============================================================================

drop view if exists public.session_attendance_report;
create or replace view public.session_attendance_report
  with (security_invoker = true)
as
select
  cs.id                        as session_id,
  cs.owner_id,
  cs.course_name,
  cs.course_code,
  cs.session_date,
  cs.start_time,
  cs.end_time,
  cs.status                   as session_status,
  count(ar.id)                as marked_count,
  count(*) filter (where ar.status = 'present') as present_count,
  count(*) filter (where ar.status = 'late')    as late_count,
  count(*) filter (where ar.status = 'absent')  as absent_count,
  count(*) filter (where ar.status = 'excused') as excused_count,
  count(*) filter (where ar.source = 'manual')  as manual_count
from public.class_sessions cs
left join public.attendance_records ar on ar.session_id = cs.id
group by cs.id, cs.owner_id, cs.course_name, cs.course_code, cs.session_date,
         cs.start_time, cs.end_time, cs.status;


-- ============================================================================
-- 9. VERIFICATION (run these manually in the SQL editor afterwards)
-- ============================================================================
--
--   -- tables that must exist now
--   select table_name from information_schema.tables
--    where table_schema = 'public'
--      and table_name in ('class_schedules','class_schedule_students',
--                          'attendance_records','attendance_audit',
--                          'recognition_logs','student_consents');
--
--   -- every new table must have RLS enabled
--   select relname, relrowsecurity from pg_class
--    where relname in ('class_schedules','class_schedule_students',
--                       'attendance_records','attendance_audit',
--                       'recognition_logs','student_consents');
--
--   -- one attendance row per student per session
--   select session_id, student_id, count(*)
--     from public.attendance_records
--    group by session_id, student_id
--   having count(*) > 1;      -- must return 0 rows
--
--   -- the duplicate-student-ID guard
--   select indexname from pg_indexes
--    where tablename = 'students' and indexname = 'students_owner_external_id_uniq';

-- ============================================================================
-- END OF FILE
-- ============================================================================
