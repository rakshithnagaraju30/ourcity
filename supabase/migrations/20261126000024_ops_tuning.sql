-- ============================================================
-- OPERATIONS TUNING — the worker / office system's named constants.
-- This file is the one place they are defined. Triggers, policies and
-- the apps all read them from here (the apps via ops_settings()).
--
-- To change one without wiping data: edit it here, then run the edited
-- function in the Studio SQL editor (or ship it as a new migration).
-- ============================================================

-- Proof radius, metres: a clearance photo taken further than this from the
-- report is rejected. (Replaces the copy in the spot tuning migration, so
-- the van route sheets and the worker app share one value.)
create or replace function public.proof_radius_m()
returns double precision
language sql stable
set search_path = public
as $$ select 100::double precision $$;

-- A spot open longer than this many days counts as stale on the office overview.
create or replace function public.stale_after_days()
returns int
language sql stable
set search_path = public
as $$ select 7 $$;

-- Local time of the workers' morning push digest (India time).
create or replace function public.digest_time()
returns time
language sql stable
set search_path = public
as $$ select time '07:00' $$;

-- What the apps need to know, in one call.
create or replace function public.ops_settings()
returns json
language sql stable
set search_path = public
as $$
  select json_build_object(
    'proof_radius_m', proof_radius_m(),
    'stale_after_days', stale_after_days(),
    'digest_time', to_char(digest_time(), 'HH24:MI')
  );
$$;

revoke execute on function public.ops_settings() from public, anon;
grant execute on function public.ops_settings() to authenticated;
