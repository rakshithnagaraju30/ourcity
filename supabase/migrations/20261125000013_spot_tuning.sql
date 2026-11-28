-- ============================================================
-- SPOT TUNING — the three numbers that shape the spot lifecycle.
-- This file is the only place they are defined. Every trigger and
-- function reads them from here; the driver page reads the proof
-- radius through route_sheet().
--
-- To change one without wiping data: edit the number, then paste
-- the edited function into the Studio SQL editor
-- (http://127.0.0.1:55323) and run it. (`npx supabase db reset`
-- also picks it up, but resets the database to the seed data.)
-- ============================================================

-- 1. Spot matching radius, metres. A new report within this distance of an
--    existing spot in the same city joins that spot instead of making a new
--    one. Too tight: one pile becomes five spots. Too loose: two real spots
--    on one street merge.
create or replace function spot_match_radius_m()
returns double precision
language sql stable
as $$ select 50::double precision $$;

-- 2. Chronic threshold: how many times a spot must come back after being
--    cleared before it counts as chronic. With 2, a spot needs at least
--    3 reports (the first, plus 2 comebacks).
create or replace function spot_chronic_recurrences()
returns int
language sql stable
as $$ select 2 $$;

-- 3. Proof radius, metres. A driver's "cleared" photo is rejected when it
--    was taken further than this from the spot.
create or replace function proof_radius_m()
returns double precision
language sql stable
as $$ select 100::double precision $$;
