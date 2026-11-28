-- ============================================================
-- REGISTRY TUNING — the vehicle / contractor registry's named constants.
-- This file is the ONE place they are defined. The registry migration,
-- the performance views and the UI (via registry_settings()) read them here.
--
-- To change one without wiping data: edit it here, run the edited function
-- in the Studio SQL editor, then `select refresh_registry_performance();`.
-- ============================================================

-- Contractor and vehicle performance look back this many days.
create or replace function public.performance_period_days()
returns int language sql immutable set search_path = public
as $$ select 30 $$;

-- How often pg_cron refreshes contractor_performance / vehicle_performance,
-- minutes. After changing it run `select schedule_registry_refresh();`.
create or replace function public.registry_refresh_minutes()
returns int language sql immutable set search_path = public
as $$ select 15 $$;

-- "The van didn't come" reports per device per India calendar day (across
-- all wards; one per ward per day is a table constraint).
create or replace function public.missed_collection_daily_limit()
returns int language sql immutable set search_path = public
as $$ select 5 $$;

-- Registration numbers are stored uppercase with all spaces and hyphens
-- stripped: "dl 1c-ab 1234" -> "DL1CAB1234".
create or replace function public.normalize_plate(p text)
returns text language sql immutable set search_path = public
as $$ select nullif(upper(regexp_replace(coalesce(p, ''), '[\s-]', '', 'g')), '') $$;

-- Loose check against the Indian plate formats. Failing it is a WARNING
-- shown in the registry, never a rejection: older and special-series plates vary.
--   state series  DL1CAB1234   ^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$
--   BH series     22BH1234AA   ^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$
create or replace function public.plate_format_ok(p text)
returns boolean language sql immutable set search_path = public
as $$
  select coalesce(p ~ '^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$'
               or p ~ '^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$', false)
$$;
