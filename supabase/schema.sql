-- ============================================================
-- ClassVision AI (EduVision) - Supabase Schema
-- Project: classroom engagement analysis
-- Run this in Supabase SQL Editor (Dashboard -> SQL Editor -> New query)
-- ============================================================

-- Extensions
create extension if not exists "pgcrypto";

-- ------------------------------------------------------------
-- Updated-at trigger helper
-- ------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ------------------------------------------------------------
-- Profiles (extends auth.users) - profile editing
-- ------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  display_name text,
  avatar_url text,
  role text not null default 'teacher' check (role in ('teacher', 'admin', 'researcher', 'student')),
  institution text,
  department text,
  bio text,
  phone text,
  timezone text default 'UTC',
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- Auto-create profile on signup
-- FIX: now also reads 'role' from raw_user_meta_data (authService passes it on signUp)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, display_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data ->> 'role', 'teacher')
  )
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ------------------------------------------------------------
-- Model registry - available models & model change support
-- ------------------------------------------------------------
create table if not exists public.models (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null,
  category text not null check (category in (
    'face_detection', 'landmark_extraction', 'gaze_estimation',
    'pose_estimation', 'engagement_scoring', 'object_detection', 'drowsiness'
  )),
  provider text,
  version text,
  description text,
  config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger models_set_updated_at
before update on public.models
for each row execute function public.set_updated_at();

-- FIX: enforce only one default per category (partial unique index)
create unique index if not exists models_one_default_per_category
  on public.models (category)
  where is_default = true;

-- Per-user active model selection
create table if not exists public.user_model_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  model_id uuid references public.models(id) on delete set null,
  model_key text,
  parameters jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, category)
);

create trigger user_model_settings_set_updated_at
before update on public.user_model_settings
for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Application settings (CV, engagement, alerts, privacy)
-- ------------------------------------------------------------
create table if not exists public.app_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  section text not null check (section in ('cv', 'engagement', 'alerts', 'privacy', 'system')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, section)
);

create trigger app_settings_set_updated_at
before update on public.app_settings
for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Class sessions
-- ------------------------------------------------------------
create table if not exists public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  course_name text not null,
  course_code text,
  teacher_name text,
  room text,
  session_date date,
  start_time timestamptz,
  end_time timestamptz,
  status text not null default 'scheduled' check (status in ('scheduled', 'active', 'completed', 'cancelled')),
  total_students integer default 0,
  present_students integer default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists class_sessions_owner_idx on public.class_sessions(owner_id);
create index if not exists class_sessions_status_idx on public.class_sessions(status);
-- FIX: added compound index used by listSessions (order by created_at desc)
create index if not exists class_sessions_owner_created_idx on public.class_sessions(owner_id, created_at desc);

create trigger class_sessions_set_updated_at
before update on public.class_sessions
for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Students
-- ------------------------------------------------------------
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  external_id text,
  full_name text not null,
  avatar text,
  seat_label text,
  email text,
  metadata jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists students_owner_idx on public.students(owner_id);

create trigger students_set_updated_at
before update on public.students
for each row execute function public.set_updated_at();

-- Session <-> student association with live state
create table if not exists public.session_students (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.class_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  seat_label text,
  present boolean not null default true,
  latest_engagement_score numeric(5,2),
  latest_attention_level text check (latest_attention_level in ('High', 'Medium', 'Low')),
  latest_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, student_id)
);

create index if not exists session_students_session_idx on public.session_students(session_id);
-- FIX: added student_id index for reverse lookups
create index if not exists session_students_student_idx on public.session_students(student_id);

create trigger session_students_set_updated_at
before update on public.session_students
for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Engagement results / snapshots
-- ------------------------------------------------------------
create table if not exists public.engagement_results (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.class_sessions(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  captured_at timestamptz not null default now(),
  engagement_score numeric(5,2) not null check (engagement_score >= 0 and engagement_score <= 100),
  confusion_score numeric(5,2) check (confusion_score >= 0 and confusion_score <= 100),
  boredom_score numeric(5,2) check (boredom_score >= 0 and boredom_score <= 100),
  frustration_score numeric(5,2) check (frustration_score >= 0 and frustration_score <= 100),
  attention_level text check (attention_level in ('High', 'Medium', 'Low')),
  gaze_direction text,
  head_pose text,
  posture text,
  face_visible boolean,
  drowsy boolean default false,
  talking boolean default false,
  phone_detected boolean default false,
  model_key text,
  model_version text,
  confidence numeric(5,2),
  raw_features jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists engagement_results_session_idx on public.engagement_results(session_id, captured_at desc);
create index if not exists engagement_results_student_idx on public.engagement_results(student_id, captured_at desc);
create index if not exists engagement_results_owner_idx on public.engagement_results(owner_id);

-- Aggregated session results summary
create table if not exists public.session_result_summaries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.class_sessions(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  avg_engagement numeric(5,2),
  max_engagement numeric(5,2),
  min_engagement numeric(5,2),
  high_count integer default 0,
  medium_count integer default 0,
  low_count integer default 0,
  alert_count integer default 0,
  timeline jsonb not null default '[]'::jsonb,
  distribution jsonb not null default '{}'::jsonb,
  insights jsonb not null default '[]'::jsonb,
  report_payload jsonb not null default '{}'::jsonb,
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id)
);

-- FIX: added index for listResultSummaries (owner + generated_at desc)
create index if not exists session_result_summaries_owner_idx
  on public.session_result_summaries(owner_id, generated_at desc);

create trigger session_result_summaries_set_updated_at
before update on public.session_result_summaries
for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Behavior alerts
-- ------------------------------------------------------------
create table if not exists public.behavior_alerts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.class_sessions(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  -- FIX: added CHECK constraint matching the 6 types used in alertService.js
  alert_type text not null check (alert_type in (
    'drowsiness', 'phone', 'talking', 'gaze', 'low_engagement', 'face_not_visible'
  )),
  severity text not null check (severity in ('high', 'medium', 'low')),
  title text,
  message text not null,
  icon text,
  event_time timestamptz not null default now(),
  acknowledged boolean not null default false,
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists behavior_alerts_session_idx on public.behavior_alerts(session_id, event_time desc);
create index if not exists behavior_alerts_owner_idx on public.behavior_alerts(owner_id, acknowledged);
-- FIX: added index for time-ordered queries across all alerts per owner
create index if not exists behavior_alerts_owner_time_idx on public.behavior_alerts(owner_id, event_time desc);

-- ------------------------------------------------------------
-- Storage bucket for user avatars
-- profileService.js uploads to supabase.storage.from('avatars')
-- FIX: bucket was missing from original schema
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

-- Storage RLS policies for avatars
drop policy if exists "avatars_select_public" on storage.objects;
create policy "avatars_select_public"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own"
  on storage.objects for insert
  with check (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own"
  on storage.objects for update
  using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own"
  on storage.objects for delete
  using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

-- ------------------------------------------------------------
-- Row Level Security (RLS)
-- ------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.models enable row level security;
alter table public.user_model_settings enable row level security;
alter table public.app_settings enable row level security;
alter table public.class_sessions enable row level security;
alter table public.students enable row level security;
alter table public.session_students enable row level security;
alter table public.engagement_results enable row level security;
alter table public.session_result_summaries enable row level security;
alter table public.behavior_alerts enable row level security;

-- Profiles
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- Models: readable by all authenticated; anon sees only active
drop policy if exists "models_select_authenticated" on public.models;
create policy "models_select_authenticated" on public.models for select to authenticated using (true);
drop policy if exists "models_select_anon" on public.models;
create policy "models_select_anon" on public.models for select to anon using (is_active = true);

-- user_model_settings
drop policy if exists "user_model_settings_all_own" on public.user_model_settings;
create policy "user_model_settings_all_own" on public.user_model_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- app_settings
drop policy if exists "app_settings_all_own" on public.app_settings;
create policy "app_settings_all_own" on public.app_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- class_sessions
drop policy if exists "class_sessions_all_own" on public.class_sessions;
create policy "class_sessions_all_own" on public.class_sessions
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- students
drop policy if exists "students_all_own" on public.students;
create policy "students_all_own" on public.students
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- session_students (via session ownership)
drop policy if exists "session_students_all_own" on public.session_students;
create policy "session_students_all_own" on public.session_students
  for all using (
    exists (select 1 from public.class_sessions s where s.id = session_id and s.owner_id = auth.uid())
  ) with check (
    exists (select 1 from public.class_sessions s where s.id = session_id and s.owner_id = auth.uid())
  );

-- engagement_results
drop policy if exists "engagement_results_all_own" on public.engagement_results;
create policy "engagement_results_all_own" on public.engagement_results
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- session_result_summaries
drop policy if exists "session_result_summaries_all_own" on public.session_result_summaries;
create policy "session_result_summaries_all_own" on public.session_result_summaries
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- behavior_alerts
drop policy if exists "behavior_alerts_all_own" on public.behavior_alerts;
create policy "behavior_alerts_all_own" on public.behavior_alerts
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- ------------------------------------------------------------
-- Seed: default models (safe to re-run)
-- Only one is_default=true per category (enforced by partial unique index above)
-- ------------------------------------------------------------
insert into public.models (key, name, category, provider, version, description, is_active, is_default, config)
values
  ('yolov5-face',         'YOLOv5 Face',                  'face_detection',      'YOLOv5',           '5.0',    'YOLOv5-based face detector',                                    true, false, '{"speed":"fast"}'),
  ('yolov8-face',         'YOLOv8 Face',                  'face_detection',      'YOLOv8',           '8.0',    'YOLOv8 face detection model',                                   true, true,  '{"speed":"balanced"}'),
  ('mediapipe-face',      'MediaPipe Face Detection',     'face_detection',      'MediaPipe',        'latest', 'MediaPipe face detection',                                      true, false, '{}'),
  ('retinaface',          'RetinaFace',                   'face_detection',      'RetinaFace',       '1.0',    'RetinaFace detector',                                           true, false, '{"accuracy":"high"}'),
  ('mediapipe-landmarks', 'MediaPipe FaceMesh',           'landmark_extraction', 'MediaPipe',        'latest', '468 3D facial landmarks',                                       true, true,  '{"points":468}'),
  ('gazeml',              'GazeML',                       'gaze_estimation',     'GazeML',           '1.0',    'Gaze direction estimation',                                     true, true,  '{}'),
  ('mediapipe-pose',      'MediaPipe Pose',               'pose_estimation',     'MediaPipe',        'latest', 'Posture/pose analysis',                                         true, true,  '{}'),
  ('daisee-lstm',         'DAiSEE LSTM Engagement',       'engagement_scoring',  'PyTorch',          '2.1',    'Custom LSTM trained on DAiSEE for engagement/confusion scoring', true, true,  '{"labels":["boredom","engagement","confusion","frustration"]}'),
  ('daisee-dnn-tfjs',     'DAiSEE DNN (TF.js)',           'engagement_scoring',  'TensorFlow.js',    '1.0',    'Browser-side DAiSEE-derived engagement scoring',                true, false, '{"runtime":"browser"}'),
  ('yolo-phone',          'YOLO Phone/Object',            'object_detection',    'YOLOv8',           '8.0',    'Phone and distraction object detection',                        true, true,  '{"classes":["cell phone"]}'),
  ('ear-drowsiness',      'EAR Drowsiness',               'drowsiness',          'OpenCV/MediaPipe', '1.0',    'Eye Aspect Ratio drowsiness detection',                         true, true,  '{"threshold":0.25}')
on conflict (key) do update set
  name        = excluded.name,
  category    = excluded.category,
  provider    = excluded.provider,
  version     = excluded.version,
  description = excluded.description,
  config      = excluded.config,
  is_active   = excluded.is_active,
  updated_at  = now();

-- ------------------------------------------------------------
-- View: latest result per student per session
-- FIX: security_invoker=true so it respects the caller's RLS (not definer's)
-- ------------------------------------------------------------
drop view if exists public.latest_session_student_results;
create or replace view public.latest_session_student_results
  with (security_invoker = true)
as
select distinct on (session_id, student_id)
  *
from public.engagement_results
where student_id is not null
order by session_id, student_id, captured_at desc;

-- Done.
-- After running: verify tables, RLS, Storage bucket, and Auth trigger in Supabase Dashboard.
