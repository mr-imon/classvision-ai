-- ============================================================
-- ClassVision AI - Schema Patch v2
-- ----------------------------------------------------------------
-- SUPERSEDED: supabase/supabase_final.sql already contains everything
-- this patch adds (plus the fixes below). You do NOT need to run this
-- file — supabase_final.sql is self-sufficient on its own.
--
-- It is kept for reference and for projects that want the admin
-- policies on their own.
--
-- IMPORTANT FIX (applied here too):
--   The original version of this patch inlined the admin check into
--   the policies:
--
--       or exists (select 1 from public.profiles p
--                    where p.id = auth.uid() and p.role = 'admin')
--
--   A policy on `profiles` may not query `profiles` again, otherwise
--   PostgreSQL aborts with:
--
--       ERROR: infinite recursion detected in policy for relation "profiles"
--
--   Because nearly every table's policy reaches `profiles`, that single
--   mistake broke reads on 11 tables — including `class_schedules`, so
--   creating a class schedule failed.
--
--   The check now lives in a SECURITY DEFINER function, which bypasses
--   RLS inside the function body and therefore breaks the recursion.
-- ============================================================

-- ------------------------------------------------------------
-- 1. The admin check helper
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 2. Admin RLS policies
--    Allow admins to SELECT all rows in owner-scoped tables.
--    Admins keep their own owner_id rows automatically via
--    the existing "all_own" policy. These SELECT-all policies
--    let the Admin Panel read every user's data.
-- ------------------------------------------------------------

-- profiles: admin can read all profiles (needed for user table in AdminPanel)
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin" on public.profiles
  for select
  using (
    auth.uid() = id
    or public.is_admin()
  );

-- Drop old own-only select and replace with the combined one above
drop policy if exists "profiles_select_own" on public.profiles;

-- class_sessions: admin can read and delete any session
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

-- Drop old combined policy and re-create as insert/update only (select/delete split above)
drop policy if exists "class_sessions_all_own" on public.class_sessions;
create policy "class_sessions_insert_own" on public.class_sessions
  for insert with check (auth.uid() = owner_id);
create policy "class_sessions_update_own" on public.class_sessions
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- behavior_alerts: admin can read and update (acknowledge) any alert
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

-- Drop old combined policy; re-create insert/delete as own-only
drop policy if exists "behavior_alerts_all_own" on public.behavior_alerts;
create policy "behavior_alerts_insert_own" on public.behavior_alerts
  for insert with check (auth.uid() = owner_id);
create policy "behavior_alerts_delete_own" on public.behavior_alerts
  for delete using (auth.uid() = owner_id);

-- models: admin can insert / update / delete models (service-role or admin)
drop policy if exists "models_write_admin" on public.models;
create policy "models_write_admin" on public.models
  for all
  using (
    public.is_admin()
  )
  with check (
    public.is_admin()
  );

-- profiles: admin can update any profile role (role change in AdminPanel)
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

-- Drop old own-only update and replace with admin-aware above
drop policy if exists "profiles_update_own" on public.profiles;

-- ------------------------------------------------------------
-- 3. Done.
-- After running: test by logging in as an admin user and
--   visiting the Admin Panel in the UI.
-- ============================================================
