-- Security and performance fixes from `supabase db advisors`.

-- 1. RLS on the remaining public tables. No policies on purpose: the browser
--    never reads them directly, only through security-definer functions
--    (jurisdictions_at runs inside the report trigger, report_area,
--    ward_report_counts, chronic_spots, get_report_detail…), which run as the
--    table owner and are unaffected.
alter table public.jurisdictions enable row level security;
alter table public.report_jurisdictions enable row level security;
alter table public.representatives enable row level security;

-- Local stacks grant anon full table rights by default; take them away so
-- these tables are closed even if RLS is ever switched off by mistake.
revoke all on public.jurisdictions, public.report_jurisdictions, public.representatives
  from anon, authenticated;

-- 2. Trigger functions are not API endpoints.
revoke execute on function public.enforce_report_rules() from public, anon, authenticated;
revoke execute on function public.link_report_jurisdictions() from public, anon, authenticated;

-- 3. Fixed search_path on the small helper functions.
alter function public.daily_report_limit() set search_path = public;
alter function public.spot_match_radius_m() set search_path = public;
alter function public.spot_chronic_recurrences() set search_path = public;
alter function public.proof_radius_m() set search_path = public;
alter function public.india_today() set search_path = public;
alter function public.reports_in_view(double precision, double precision, double precision, double precision)
  set search_path = public;

-- 4. Anonymous inserts were "with check (true)". The before-insert triggers
--    already force status, moderation, timestamps and the daily cap; this
--    closes what they did not:
--    - photos must come from our own storage bucket (no hot-linking any URL)
--    - the report must be inside its city's ward extent (when known)
--    - the waste type must be one the wizard offers
drop policy "anon can insert reports" on public.reports;
create policy "anon can insert reports"
on public.reports for insert
to anon
with check (
  photo_url like '%/storage/v1/object/public/report-photos/%'
  and (thumb_url is null or thumb_url like '%/storage/v1/object/public/report-photos/%')
  and category in ('garbage_pile', 'overflowing_bin', 'debris', 'dead_animal', 'burning_waste', 'other')
  and exists (
    select 1 from public.cities c
    where c.id = city_id
      and (c.min_lat is null
           or (lat between c.min_lat - 0.02 and c.max_lat + 0.02
               and lng between c.min_lng - 0.02 and c.max_lng + 0.02))
  )
);

-- 5. Indexes for foreign keys (joins and cascades stay fast as data grows).
create index if not exists jurisdictions_parent_id_idx on public.jurisdictions (parent_id);
create index if not exists report_jurisdictions_jurisdiction_id_idx on public.report_jurisdictions (jurisdiction_id);
create index if not exists reports_city_id_idx on public.reports (city_id);
create index if not exists reports_cleared_item_id_idx on public.reports (cleared_item_id);
create index if not exists representatives_jurisdiction_id_idx on public.representatives (jurisdiction_id);
create index if not exists spots_jurisdiction_id_idx on public.spots (jurisdiction_id);
create index if not exists vehicles_city_id_idx on public.vehicles (city_id);
create index if not exists vehicles_jurisdiction_id_idx on public.vehicles (jurisdiction_id);
