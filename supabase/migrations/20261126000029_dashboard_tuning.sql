-- ============================================================
-- DASHBOARD TUNING — the authority dashboard's named constants.
-- This file is the ONE place they are defined. The materialised views,
-- the reopen trigger and the dashboard UI (via dashboard_settings()) all
-- read them from here; nothing is repeated in JavaScript.
--
-- To change one without wiping data: edit it here, run the edited
-- function in the Studio SQL editor (or ship it as a new migration), then
-- `select refresh_dashboard();` so the views pick it up straight away.
-- ============================================================

-- Hotspot grid: hexagon size, metres across (corner to corner).
-- Changing it changes every cell id, so causes already set on cells are
-- left behind on the old ids. Pick it once.
create or replace function public.hex_cell_across_m()
returns double precision language sql immutable set search_path = public
as $$ select 150::double precision $$;

-- Hotspots look at reports from this many days back.
create or replace function public.hotspot_window_days()
returns int language sql immutable set search_path = public
as $$ select 180 $$;

-- A cell is a BLACK SPOT when it came back after a clearance at least this
-- many times...
create or replace function public.black_spot_min_recurrences()
returns int language sql immutable set search_path = public
as $$ select 2 $$;

-- ...and had reports in at least this many different calendar months.
create or replace function public.black_spot_min_active_months()
returns int language sql immutable set search_path = public
as $$ select 3 $$;

-- Root-cause suggestion: a bin further than this from the cell centre
-- counts as "no bin nearby".
create or replace function public.bin_far_m()
returns double precision language sql immutable set search_path = public
as $$ select 200::double precision $$;

-- A new report within this distance of a cleared report reopens it.
create or replace function public.reopen_radius_m()
returns double precision language sql immutable set search_path = public
as $$ select 50::double precision $$;

-- Open longer than this many days = stale. (Moved here from the ops tuning
-- file so the dashboard and the office app share one value; this
-- definition replaces that one.)
create or replace function public.stale_after_days()
returns int language sql stable set search_path = public
as $$ select 7 $$;

-- Exploratory DBSCAN clustering (explore_report_clusters): neighbour
-- distance in metres and the minimum cluster size.
create or replace function public.dbscan_eps_m()
returns double precision language sql immutable set search_path = public
as $$ select 50::double precision $$;

create or replace function public.dbscan_min_points()
returns int language sql immutable set search_path = public
as $$ select 3 $$;

-- How often pg_cron refreshes the dashboard's materialised views, minutes.
-- After changing it run `select schedule_dashboard_refresh();`.
create or replace function public.dashboard_refresh_minutes()
returns int language sql immutable set search_path = public
as $$ select 10 $$;
