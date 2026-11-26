-- ============================================================================
-- ClassVision AI — database verification checks
-- ---------------------------------------------------------------------------
-- This file contains NO schema changes. It only reads the database and
-- reports PASS / FAIL for each check.
--
-- Run it in the Supabase SQL Editor (Dashboard -> SQL Editor -> New query)
-- AFTER supabase_final.sql has been applied. It is a single statement, so it
-- returns one table with one row per check.
--
-- NOTE: this is a .sql file. Do not paste README.md into the SQL editor —
--   Markdown headings ("# ...") are not valid SQL.
-- ============================================================================

with raw as (

  -- 1. Every table the app needs must exist
  select 1 as ord,
    '1. All required tables exist'::text as check_name,
    case when (
      select count(*) from information_schema.tables
       where table_schema = 'public'
         and table_name in (
           'profiles', 'models', 'user_model_settings', 'app_settings',
           'class_sessions', 'students', 'session_students',
           'engagement_results', 'session_result_summaries', 'behavior_alerts',
           'student_face_embeddings',
           'class_schedules', 'class_schedule_students',
           'attendance_records', 'attendance_audit',
           'recognition_logs', 'student_consents'
         )
    ) = 17 then 'PASS' else 'FAIL' end as result,
    'expected 17 tables'::text as detail

  -- 2. Row level security must be enabled everywhere the app writes
  union all
  select 2,
    '2. RLS enabled on every writable table',
    case when (
      select count(*) from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relrowsecurity
         and c.relname in (
           'students', 'class_sessions', 'session_students',
           'engagement_results', 'behavior_alerts', 'student_face_embeddings',
           'class_schedules', 'class_schedule_students',
           'attendance_records', 'attendance_audit',
           'recognition_logs', 'student_consents'
         )
    ) = 12 then 'PASS' else 'FAIL' end,
    'expected 12 tables with RLS on'

  -- 3. No policy may query its own table (the infinite-recursion trap).
  --    The check looks for the policy's own table appearing in a FROM/JOIN
  --    clause of its expression. A mere column reference (auth.uid() = id)
  --    is harmless and is deliberately not matched.
  union all
  select 3,
    '3. No self-referencing RLS policy (recursion)',
    case when (
      select count(*)
        from pg_policy p
        join pg_class c on c.oid = p.polrelid
       where coalesce(pg_get_expr(p.polqual, p.polrelid), '')
              ~* ('(from|join)[[:space:]]+([a-z_0-9]+\.)?' || c.relname || '([[:space:]]|\)|,)')
          or coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
              ~* ('(from|join)[[:space:]]+([a-z_0-9]+\.)?' || c.relname || '([[:space:]]|\)|,)')
    ) = 0 then 'PASS' else 'FAIL' end,
    'a policy querying its own table breaks every read'

  -- 4. The admin helper must exist
  union all
  select 4,
    '4. public.is_admin() helper exists',
    case when exists (
      select 1 from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'is_admin'
    ) then 'PASS' else 'FAIL' end,
    'SECURITY DEFINER helper that breaks the recursion trap'

  -- 5. A student may never be counted twice in one session
  union all
  select 5,
    '5. No duplicated attendance rows',
    case when (
      select count(*) from (
        select session_id, student_id from public.attendance_records
         group by session_id, student_id having count(*) > 1
      ) d
    ) = 0 then 'PASS' else 'FAIL' end,
    'UNIQUE (session_id, student_id) must hold'

  -- 6. Student IDs must be unique per teacher
  union all
  select 6,
    '6. Unique student ID index present',
    case when exists (
      select 1 from pg_indexes
       where schemaname = 'public' and tablename = 'students'
         and indexname = 'students_owner_external_id_uniq'
    ) then 'PASS' else 'FAIL' end,
    'duplicate registrations are rejected by Postgres'

  -- 7. The updated_at triggers must exist
  union all
  select 7,
    '7. updated_at triggers present',
    case when (
      select count(*) from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal
         and c.relname in (
           'class_schedules', 'attendance_records', 'student_consents',
           'student_face_embeddings', 'students', 'class_sessions',
           'session_students', 'session_result_summaries'
         )
         and t.tgname like '%set_updated_at'
    ) >= 8 then 'PASS' else 'FAIL' end,
    'every mutable table keeps its updated_at current'

  -- 8. The active-session guard must exist
  union all
  select 8,
    '8. Active-session attendance guard present',
    case when exists (
      select 1 from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal
         and c.relname = 'attendance_records'
         and t.tgname = 'attendance_records_active_session_guard'
    ) then 'PASS' else 'FAIL' end,
    'automatic attendance is refused unless the session is active'

  -- 9. The attendance writer must exist
  union all
  select 9,
    '9. public.mark_attendance() exists',
    case when exists (
      select 1 from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'mark_attendance'
    ) then 'PASS' else 'FAIL' end,
    'idempotent attendance writer'

  -- 10. The reporting view must exist
  union all
  select 10,
    '10. session_attendance_report view exists',
    case when exists (
      select 1 from pg_views
       where schemaname = 'public' and viewname = 'session_attendance_report'
    ) then 'PASS' else 'FAIL' end,
    'per-session attendance summary'

  -- 11. No schedule may end before it starts
  union all
  select 11,
    '11. Schedule time-order constraint present',
    case when exists (
      select 1 from pg_constraint
       where conrelid = 'public.class_schedules'::regclass
         and conname = 'class_schedules_time_order'
    ) then 'PASS' else 'FAIL' end,
    'end_time must be after start_time'

  -- 12. The new tables must be reachable by the authenticated role
  union all
  select 12,
    '12. Grants to the authenticated role',
    case when (
      select count(distinct table_name) from information_schema.role_table_grants
       where grantee = 'authenticated'
         and table_schema = 'public'
         and table_name in (
           'class_schedules', 'class_schedule_students',
           'attendance_records', 'attendance_audit',
           'recognition_logs', 'student_consents'
         )
         and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
    ) = 6 then 'PASS' else 'FAIL' end,
    'the React client writes with the user''s own session'

)

select
  check_name,
  result,
  case when result = 'PASS' then '✓' else '✗' end as status,
  detail
from raw
order by ord;
