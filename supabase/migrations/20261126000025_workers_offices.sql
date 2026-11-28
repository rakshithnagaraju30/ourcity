-- Worker and office system. Every data restriction here is a Postgres
-- row-level-security policy: the apps only ever see what these allow, so
-- calling the API directly gains nothing.
--
-- Roles:
--   anon           the public app (unchanged)
--   authenticated  a signed-in worker or office admin. Which one, and what
--                  they may see, comes from the helper functions below.
set search_path = public, extensions;

-- Zones (e.g. Mumbai's administrative wards) are a jurisdiction level too.
alter table jurisdictions drop constraint jurisdictions_level_check;
alter table jurisdictions add constraint jurisdictions_level_check
  check (level in ('ward', 'zone', 'assembly', 'parliament', 'ulb', 'district', 'state'));

-- ════════════════════════════════════════════
-- SCHEMA
-- ════════════════════════════════════════════
create table offices (
  id serial primary key,
  city_id int references cities (id) not null,
  name text not null,                                    -- "West Zone Office"
  -- The zone this office runs. Null = every ward in the city.
  zone_jurisdiction_id bigint references jurisdictions (id),
  contact_phone text,
  is_active boolean default true,
  created_at timestamptz default now()
);
create index offices_city_idx on offices (city_id);
create index offices_zone_idx on offices (zone_jurisdiction_id);

create table workers (
  id uuid primary key default gen_random_uuid(),
  office_id int references offices (id) not null,
  auth_user_id uuid references auth.users (id) unique,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'), -- E.164, e.g. +919876543210
  vehicle_code text check (char_length(vehicle_code) <= 20),  -- "KA-01-G-1234"
  is_active boolean default true,
  enrolled_at timestamptz default now(),
  enrolled_by uuid,
  unique (office_id, phone)
);

create table worker_areas (
  worker_id uuid references workers (id) on delete cascade,
  jurisdiction_id bigint references jurisdictions (id),
  assigned_at timestamptz default now(),
  primary key (worker_id, jurisdiction_id)
);
create index worker_areas_jur_idx on worker_areas (jurisdiction_id);

create table office_admins (
  auth_user_id uuid references auth.users (id) primary key,
  office_id int references offices (id) not null,
  name text,
  created_at timestamptz default now()
);
create index office_admins_office_idx on office_admins (office_id);

create table clearances (
  id uuid primary key default gen_random_uuid(),
  report_id uuid references reports (id) not null,
  worker_id uuid references workers (id) not null,
  after_photo_url text not null,
  lat double precision not null,
  lng double precision not null,
  captured_at timestamptz not null,
  distance_from_report_m real,
  created_at timestamptz default now(),
  -- Office verification.
  review_status text not null default 'pending' check (review_status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  -- When the worker saw that it was sent back (the in-app badge).
  worker_seen_at timestamptz
);
create index clearances_report_idx on clearances (report_id);
create index clearances_worker_idx on clearances (worker_id, created_at);

-- "Can't clear this" — recorded, so a worker can say why instead of ignoring the list.
create table clearance_issues (
  id uuid primary key default gen_random_uuid(),
  report_id uuid references reports (id) not null,
  worker_id uuid references workers (id) not null,
  reason text not null check (reason in ('not_accessible', 'too_large', 'nothing_there', 'not_my_area')),
  created_at timestamptz default now()
);
create index clearance_issues_report_idx on clearance_issues (report_id);
create index clearance_issues_worker_idx on clearance_issues (worker_id);

-- The office moving a spot to a specific worker (otherwise the ward decides).
create table report_assignments (
  report_id uuid references reports (id) on delete cascade primary key,
  worker_id uuid references workers (id) on delete cascade not null,
  assigned_by uuid references auth.users (id),
  assigned_at timestamptz default now()
);
create index report_assignments_worker_idx on report_assignments (worker_id);

alter table reports
  add column cleared_by_worker_id uuid references workers (id),
  add column after_photo_url text,
  add column cleared_clearance_id uuid references clearances (id);
create index reports_cleared_by_worker_idx on reports (cleared_by_worker_id);
create index reports_cleared_clearance_idx on reports (cleared_clearance_id);
-- (reports.cleared_at already exists from the spot lifecycle.)

-- ════════════════════════════════════════════
-- HELPERS — stable security definer, so policies stay readable and
-- Postgres evaluates each once per statement.
-- ════════════════════════════════════════════
create or replace function my_worker_id() returns uuid
language sql stable security definer set search_path = public as $$
  select w.id from workers w
  join offices o on o.id = w.office_id
  where w.auth_user_id = auth.uid() and w.is_active and o.is_active
  limit 1;
$$;

create or replace function my_office_id() returns int
language sql stable security definer set search_path = public as $$
  select office_id from (
    select a.office_id from office_admins a join offices o on o.id = a.office_id
    where a.auth_user_id = auth.uid() and o.is_active
    union all
    select w.office_id from workers w join offices o on o.id = w.office_id
    where w.auth_user_id = auth.uid() and w.is_active and o.is_active
  ) x limit 1;
$$;

-- Only office ADMINS manage workers; a worker of the same office must not.
create or replace function my_admin_office_id() returns int
language sql stable security definer set search_path = public as $$
  select a.office_id from office_admins a join offices o on o.id = a.office_id
  where a.auth_user_id = auth.uid() and o.is_active
  limit 1;
$$;

-- The wards an office runs: inside its zone, or the whole city without one.
create or replace function office_ward_ids(p_office_id int) returns setof bigint
language sql stable security definer set search_path = public, extensions as $$
  select w.id
  from offices o
  join jurisdictions w on w.city_id = o.city_id and w.level = 'ward'
  left join jurisdictions z on z.id = o.zone_jurisdiction_id
  where o.id = p_office_id
    and (o.zone_jurisdiction_id is null
         or (w.geom is not null and z.geom is not null
             and ST_Intersects(z.geom, ST_PointOnSurface(w.geom))));
$$;

create or replace function my_ward_ids() returns setof bigint
language sql stable security definer set search_path = public as $$
  select jurisdiction_id from worker_areas where worker_id = my_worker_id();
$$;

-- A worker sees a report if the office assigned it to him, or it is in one
-- of his wards and not assigned to someone else.
create or replace function worker_can_see_report(p_report_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select my_worker_id() is not null and (
    exists (select 1 from report_assignments ra
            where ra.report_id = p_report_id and ra.worker_id = my_worker_id())
    or (
      not exists (select 1 from report_assignments ra where ra.report_id = p_report_id)
      and exists (select 1 from report_jurisdictions rj
                  where rj.report_id = p_report_id
                    and rj.jurisdiction_id in (select my_ward_ids()))
    )
  );
$$;

create or replace function report_in_office(p_report_id uuid, p_office_id int) returns boolean
language sql stable security definer set search_path = public as $$
  select p_office_id is not null and exists (
    select 1 from report_jurisdictions rj
    where rj.report_id = p_report_id
      and rj.jurisdiction_id in (select office_ward_ids(p_office_id))
  );
$$;

create or replace function worker_in_office(p_worker_id uuid, p_office_id int) returns boolean
language sql stable security definer set search_path = public as $$
  select p_office_id is not null
     and exists (select 1 from workers where id = p_worker_id and office_id = p_office_id);
$$;

-- ════════════════════════════════════════════
-- ACCESS: start from nothing, then grant exactly what each role needs.
-- (Local stacks grant anon/authenticated everything by default.)
-- ════════════════════════════════════════════
revoke all on offices, workers, worker_areas, office_admins, clearances, clearance_issues, report_assignments
  from anon, authenticated;
revoke usage, select on sequence offices_id_seq from anon, authenticated;

alter table offices enable row level security;
alter table workers enable row level security;
alter table worker_areas enable row level security;
alter table office_admins enable row level security;
alter table clearances enable row level security;
alter table clearance_issues enable row level security;
alter table report_assignments enable row level security;

-- ---- reports ----------------------------------------------------------
-- The anon policies are untouched: the public still sees approved reports.
-- Signed-in users get named columns only (no device fingerprint).
revoke all on reports from authenticated;
grant select (id, city_id, lat, lng, photo_url, thumb_url, description, category, status,
              created_at, landmark, severity, area_name, seen_count, spot_id,
              cleared_at, cleared_by_worker_id, after_photo_url, moderation_status)
  on reports to authenticated;

create policy "worker reads reports in own area" on reports
  for select to authenticated
  using (moderation_status = 'approved' and worker_can_see_report(id));

create policy "office reads reports in own zone" on reports
  for select to authenticated
  using (report_in_office(id, my_admin_office_id()));

-- ---- clearances -------------------------------------------------------
grant select, insert (report_id, worker_id, after_photo_url, lat, lng, captured_at) on clearances to authenticated;

-- Only as himself, and only for a report in his area — even if he sends
-- another report's id directly.
create policy "worker clears own area" on clearances
  for insert to authenticated
  with check (worker_id = my_worker_id() and worker_can_see_report(report_id));

create policy "worker reads own clearances" on clearances
  for select to authenticated
  using (worker_id = my_worker_id());

create policy "office reads its workers' clearances" on clearances
  for select to authenticated
  using (worker_in_office(worker_id, my_admin_office_id()));

-- ---- clearance_issues -------------------------------------------------
grant select, insert (report_id, worker_id, reason) on clearance_issues to authenticated;

create policy "worker records issue in own area" on clearance_issues
  for insert to authenticated
  with check (worker_id = my_worker_id() and worker_can_see_report(report_id));

create policy "worker reads own issues" on clearance_issues
  for select to authenticated
  using (worker_id = my_worker_id());

create policy "office reads its workers' issues" on clearance_issues
  for select to authenticated
  using (worker_in_office(worker_id, my_admin_office_id()));

-- ---- workers ----------------------------------------------------------
-- auth_user_id is not writable here: only the enrolment function links logins.
grant select on workers to authenticated;
grant insert (office_id, name, phone, vehicle_code, is_active) on workers to authenticated;
grant update (name, phone, vehicle_code, is_active) on workers to authenticated;

create policy "office reads own workers; worker reads self" on workers
  for select to authenticated
  using (office_id = my_admin_office_id() or id = my_worker_id());

create policy "office adds own workers" on workers
  for insert to authenticated
  with check (office_id = my_admin_office_id());

create policy "office updates own workers" on workers
  for update to authenticated
  using (office_id = my_admin_office_id())
  with check (office_id = my_admin_office_id());

-- ---- worker_areas -----------------------------------------------------
grant select, insert (worker_id, jurisdiction_id), delete on worker_areas to authenticated;

create policy "office reads own areas; worker reads own" on worker_areas
  for select to authenticated
  using (worker_in_office(worker_id, my_admin_office_id()) or worker_id = my_worker_id());

-- Only wards inside the office's own zone.
create policy "office assigns wards in its zone" on worker_areas
  for insert to authenticated
  with check (
    worker_in_office(worker_id, my_admin_office_id())
    and jurisdiction_id in (select office_ward_ids(my_admin_office_id()))
  );

create policy "office removes own areas" on worker_areas
  for delete to authenticated
  using (worker_in_office(worker_id, my_admin_office_id()));

-- ---- report_assignments -----------------------------------------------
grant select, insert (report_id, worker_id), update (worker_id), delete on report_assignments to authenticated;

create policy "office reads own assignments" on report_assignments
  for select to authenticated
  using (report_in_office(report_id, my_admin_office_id()));

create policy "office assigns within its zone" on report_assignments
  for insert to authenticated
  with check (report_in_office(report_id, my_admin_office_id())
              and worker_in_office(worker_id, my_admin_office_id()));

create policy "office reassigns within its zone" on report_assignments
  for update to authenticated
  using (report_in_office(report_id, my_admin_office_id()))
  with check (worker_in_office(worker_id, my_admin_office_id()));

create policy "office unassigns within its zone" on report_assignments
  for delete to authenticated
  using (report_in_office(report_id, my_admin_office_id()));

-- ---- offices / office_admins ------------------------------------------
grant select on offices to authenticated;
create policy "own office only" on offices
  for select to authenticated
  using (id = my_office_id());

grant select on office_admins to authenticated;
create policy "admin reads own row" on office_admins
  for select to authenticated
  using (auth_user_id = auth.uid());

-- ---- wards (names for lists, never geometry) --------------------------
grant select (id, level, code, name, zone, city_id) on jurisdictions to authenticated;
create policy "own wards only" on jurisdictions
  for select to authenticated
  using (id in (select my_ward_ids()) or id in (select office_ward_ids(my_admin_office_id())));

grant select on report_jurisdictions to authenticated;
create policy "own wards only" on report_jurisdictions
  for select to authenticated
  using (jurisdiction_id in (select my_ward_ids())
         or jurisdiction_id in (select office_ward_ids(my_admin_office_id())));

grant select on cities to authenticated;
create policy "signed-in users read cities" on cities
  for select to authenticated
  using (true);

-- ════════════════════════════════════════════
-- CLEARING — server-side proof check and its effects
-- ════════════════════════════════════════════
create or replace function clearances_check()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r reports;
begin
  select * into r from reports where id = new.report_id;
  if r.status = 'cleared' then
    raise exception 'already_cleared' using errcode = 'PT409';
  end if;
  if new.after_photo_url not like '%/storage/v1/object/public/report-photos/%' then
    raise exception 'photo_not_from_storage' using errcode = 'PT400';
  end if;

  -- The proof: the photo must be taken at the spot.
  new.distance_from_report_m := ST_Distance(
    ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326)::geography,
    ST_SetSRID(ST_MakePoint(new.lng, new.lat), 4326)::geography);
  if new.distance_from_report_m > proof_radius_m() then
    raise exception 'proof_too_far' using errcode = 'PT422',
      detail = format('%s m from the report; the limit is %s m.', round(new.distance_from_report_m), proof_radius_m());
  end if;

  -- When it was taken (it may have waited offline), never in the future or > 2 days back.
  new.captured_at := least(now(), greatest(new.captured_at, now() - interval '2 days'));
  new.created_at := now();
  new.review_status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.worker_seen_at := null;
  return new;
end $$;

create trigger clearances_check
before insert on clearances
for each row execute function clearances_check();

-- A clearance clears the report and every other open report of the same spot.
create or replace function clearances_apply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_spot uuid;
begin
  select spot_id into v_spot from reports where id = new.report_id;

  update reports set
    status = 'cleared',
    cleared_at = new.captured_at,
    cleared_by_worker_id = new.worker_id,
    after_photo_url = new.after_photo_url,
    cleared_clearance_id = new.id
  where status <> 'cleared'
    and (id = new.report_id or (v_spot is not null and spot_id = v_spot));

  if v_spot is not null then
    update spots set
      last_cleared_at = new.captured_at,
      times_cleared = times_cleared + 1,
      state = case when state = 'fixed_permanently' then state else 'cleared' end
    where id = v_spot;
  end if;
  return new;
end $$;

create trigger clearances_apply
after insert on clearances
for each row execute function clearances_apply();

-- ════════════════════════════════════════════
-- OFFICE ACTIONS
-- ════════════════════════════════════════════
-- Approve or reject a clearance of one of this office's workers.
-- Rejecting reopens its reports and the spot, and the worker sees it come
-- back on the Today screen.
create or replace function review_clearance(p_clearance_id uuid, p_approve boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c clearances;
  v_spot uuid;
begin
  select * into c from clearances where id = p_clearance_id for update;
  if not found or not worker_in_office(c.worker_id, my_admin_office_id()) then
    raise exception 'clearance_not_found' using errcode = 'PT404';
  end if;
  if c.review_status <> 'pending' then
    return c.review_status;
  end if;

  update clearances set
    review_status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = c.id;

  if not p_approve then
    select spot_id into v_spot from reports where id = c.report_id;
    update reports set status = 'open', cleared_at = null, cleared_by_worker_id = null,
                       after_photo_url = null, cleared_clearance_id = null
    where cleared_clearance_id = c.id;
    if v_spot is not null then
      update spots set
        state = case when state = 'fixed_permanently' then state else 'active' end,
        needs_review = true,
        times_cleared = greatest(times_cleared - 1, 0),
        last_cleared_at = (
          select max(x.captured_at) from clearances x join reports r on r.id = x.report_id
          where r.spot_id = v_spot and x.id <> c.id and x.review_status <> 'rejected')
      where id = v_spot;
    end if;
  end if;

  return case when p_approve then 'approved' else 'rejected' end;
end $$;

-- Worker: mark sent-back clearances as seen (clears the badge).
create or replace function ack_rejected_clearances()
returns void
language sql
security definer
set search_path = public
as $$
  update clearances set worker_seen_at = now()
  where worker_id = my_worker_id() and review_status = 'rejected' and worker_seen_at is null;
$$;

-- The four overview numbers. Runs as the caller, so RLS limits it to the
-- caller's own zone: it cannot count another office's spots.
create or replace function office_overview()
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select json_build_object(
    'open_spots', (select count(distinct coalesce(spot_id, id)) from reports where status <> 'cleared'),
    'cleared_today', (select count(*) from reports
                      where cleared_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')),
    'median_days_to_clear', (select round((percentile_cont(0.5) within group (
                               order by extract(epoch from (cleared_at - created_at)) / 86400))::numeric, 1)
                             from reports where cleared_at is not null),
    'stale_open', (select count(*) from reports
                   where status <> 'cleared' and created_at < now() - make_interval(days => stale_after_days())),
    'stale_after_days', stale_after_days()
  );
$$;

-- Lock down: internal helpers and triggers are not API endpoints.
revoke execute on function my_worker_id(), my_office_id(), my_admin_office_id(), office_ward_ids(int), my_ward_ids(),
  worker_can_see_report(uuid), report_in_office(uuid, int), worker_in_office(uuid, int),
  clearances_check(), clearances_apply(), review_clearance(uuid, boolean), ack_rejected_clearances(), office_overview()
  from public, anon;
revoke execute on function clearances_check(), clearances_apply() from authenticated;
grant execute on function review_clearance(uuid, boolean), ack_rejected_clearances(), office_overview() to authenticated;
-- Helpers must stay callable inside policies evaluated as authenticated.
grant execute on function my_worker_id(), my_office_id(), my_admin_office_id(), office_ward_ids(int), my_ward_ids(),
  worker_can_see_report(uuid), report_in_office(uuid, int), worker_in_office(uuid, int) to authenticated;

-- Photos: signed-in workers upload clearance photos under clearances/.
create policy "workers upload clearance photos"
on storage.objects for insert
to authenticated
with check (bucket_id = 'report-photos' and (storage.foldername(name))[1] = 'clearances'
            and public.my_worker_id() is not null);

-- The van route sheets record their proof photo as the public "after" photo too.
create or replace function complete_route_item(
  p_code text, p_item_id bigint,
  p_lat double precision, p_lng double precision, p_accuracy real,
  p_captured_at timestamptz, p_photo_url text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  item route_items;
  s spots;
  v_at timestamptz;
begin
  select ri.* into item
  from route_items ri join vehicles vh on vh.id = ri.vehicle_id
  where ri.id = p_item_id and vh.code = p_code and vh.is_active
  for update of ri;
  if not found then
    raise exception 'route_item_not_found' using errcode = 'PT404';
  end if;
  if item.state = 'done' then return; end if;
  if item.state <> 'pending' then
    raise exception 'route_item_closed' using errcode = 'PT409';
  end if;
  if coalesce(btrim(p_photo_url), '') = '' or p_lat is null or p_lng is null then
    raise exception 'proof_required' using errcode = 'PT400';
  end if;

  select * into s from spots where id = item.spot_id for update;
  if ST_Distance(s.geog, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography) > proof_radius_m() then
    raise exception 'proof_too_far' using errcode = 'PT422',
      detail = format('Proof must be taken within %s m of the spot.', proof_radius_m());
  end if;

  v_at := least(now(), greatest(coalesce(p_captured_at, now()), now() - interval '1 day'));

  update route_items set
    state = 'done', completed_at = v_at, proof_photo_url = p_photo_url,
    proof_lat = p_lat, proof_lng = p_lng, proof_accuracy = p_accuracy, proof_captured_at = p_captured_at,
    was_predicted = (s.state <> 'active'), verification = 'pending'
  where id = item.id;

  update spots set last_cleared_at = v_at, times_cleared = times_cleared + 1, state = 'cleared', needs_review = false
  where id = s.id;

  update reports set status = 'cleared', cleared_at = v_at, cleared_item_id = item.id, after_photo_url = p_photo_url
  where spot_id = s.id and status <> 'cleared';
end $$;

-- The public detail panel: also the after photo and when it was cleared.
drop function get_report_detail(uuid);
create function get_report_detail(p_id uuid)
returns table (
  id uuid, photo_url text, lat double precision, lng double precision,
  area_name text, landmark text, category text, severity smallint,
  status text, seen_count int, created_at timestamptz,
  ward_name text, city_name text,
  after_photo_url text, cleared_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.photo_url, r.lat, r.lng, r.area_name, r.landmark,
         r.category, r.severity, r.status, r.seen_count, r.created_at,
         j.name, c.name,
         case when r.status = 'cleared' then r.after_photo_url end,
         case when r.status = 'cleared' then r.cleared_at end
  from reports r
  left join spots s on s.id = r.spot_id
  left join jurisdictions j on j.id = s.jurisdiction_id
  left join cities c on c.id = r.city_id
  where r.id = p_id and r.moderation_status = 'approved';
$$;
revoke execute on function get_report_detail(uuid) from public;
grant execute on function get_report_detail(uuid) to anon;

reset search_path;
