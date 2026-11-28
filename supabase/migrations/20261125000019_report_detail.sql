-- Report detail panel: cached area name, "I saw this too" confirmations,
-- and the single query the panel makes.

alter table reports
  add column area_name text,               -- locality, e.g. "Nagarbhavi". Resolved once, cached.
  add column seen_count int not null default 1; -- starts at 1: the person who reported it

alter table reports
  add constraint reports_area_name_length check (char_length(area_name) between 1 and 80);

create table report_seen (
  report_id   uuid references reports (id) on delete cascade,
  fingerprint text not null check (char_length(fingerprint) between 8 and 64),
  created_at  timestamptz default now(),
  primary key (report_id, fingerprint)
);
alter table report_seen enable row level security;

-- Only for reports that are on the public map.
create policy "anon may confirm" on report_seen
  for insert to anon
  with check (exists (
    select 1 from reports r where r.id = report_id and r.moderation_status = 'approved'
  ));
grant insert on report_seen to anon;

-- The reporter is already the "1" in seen_count. Their own confirmation is
-- answered like a repeat (23505 = already confirmed), so it is never counted twice.
create or replace function report_seen_not_reporter()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from reports where id = new.report_id and fingerprint = new.fingerprint) then
    raise exception 'already confirmed: reporter' using errcode = '23505';
  end if;
  return new;
end $$;

create trigger report_seen_not_reporter
before insert on report_seen
for each row execute function report_seen_not_reporter();

-- Each confirmation adds one. security definer: anon cannot update reports.
create or replace function report_seen_increment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update reports set seen_count = seen_count + 1 where id = new.report_id;
  return new;
end $$;

create trigger report_seen_increment
after insert on report_seen
for each row execute function report_seen_increment();

revoke execute on function report_seen_not_reporter() from public, anon, authenticated;
revoke execute on function report_seen_increment() from public, anon, authenticated;

-- Fills area_name only while it is still empty, so a later caller can never
-- overwrite it. anon keeps its insert/select-only access to reports.
create or replace function set_report_area(p_id uuid, p_area text)
returns void
language sql
security definer
set search_path = public
as $$
  update reports set area_name = left(btrim(p_area), 80)
  where id = p_id
    and area_name is null
    and moderation_status = 'approved'
    and nullif(btrim(p_area), '') is not null;
$$;

-- Everything the panel shows, in one query. ward_name and city_name are the
-- fallbacks for the area line, so the panel never makes a second query.
-- security definer so it can read the ward (anon has no access to
-- jurisdictions); it only ever returns approved reports.
create or replace function get_report_detail(p_id uuid)
returns table (
  id uuid, photo_url text, lat double precision, lng double precision,
  area_name text, landmark text, category text, severity smallint,
  status text, seen_count int, created_at timestamptz,
  ward_name text, city_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.photo_url, r.lat, r.lng, r.area_name, r.landmark,
         r.category, r.severity, r.status, r.seen_count, r.created_at,
         j.name, c.name
  from reports r
  left join spots s on s.id = r.spot_id
  left join jurisdictions j on j.id = s.jurisdiction_id
  left join cities c on c.id = r.city_id
  where r.id = p_id and r.moderation_status = 'approved';
$$;

grant execute on function set_report_area(uuid, text) to anon;
grant execute on function get_report_detail(uuid) to anon;
