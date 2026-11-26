-- ============================================================
-- ClassVision AI - Schema Patch v3
-- ----------------------------------------------------------------
-- SUPERSEDED: supabase/supabase_final.sql already contains everything
-- this patch adds (it creates `student_face_embeddings` when the table is
-- missing). You do NOT need to run this file.
--
-- It is kept for reference and for projects that want the biometric
-- table on its own.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Student face embeddings
--
-- One row per registered capture. A student can keep several
-- embeddings (different angles/lighting) and recognition matches
-- against all of them.
--
-- The backend (FastAPI + YuNet/SFace) computes 128-D embeddings.
-- The authenticated React client writes them here, so no
-- service-role key is needed anywhere in the browser/backend.
--
-- Biometric data is sensitive:
--   * RLS is owner-only (auth.uid() = owner_id)
--   * insert/update also verifies the referenced student belongs
--     to the same owner, so a user cannot attach embeddings to
--     another user's student id
--   * rows cascade-delete with the student or the profile
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 2. Row Level Security (owner-only)
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 3. Verification helpers (run manually if you want a sanity check)
-- ------------------------------------------------------------
-- Expected: one row per embedding, 128 values each
-- select student_id, count(*) as captures, min(embedding_dim) as dim
-- from public.student_face_embeddings
-- group by student_id
-- order by captures desc;
