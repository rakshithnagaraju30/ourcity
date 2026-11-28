-- Ward geometries are the reporting boundary. The display outline is simplified.
set search_path = public, extensions;

create or replace function jurisdictions_at(p_lat double precision,
                                            p_lng double precision)
returns setof jurisdictions
language sql stable
set search_path = public, extensions
as $$
  select * from jurisdictions
  where geom && ST_SetSRID(ST_Point(p_lng, p_lat), 4326)
    and ST_Covers(geom, ST_SetSRID(ST_Point(p_lng, p_lat), 4326));
$$;

create or replace function hierarchy_for_point(p_city_id int, p_lat double precision, p_lng double precision)
returns table (ward_id bigint, zone_id bigint, ulb_id bigint, district_id bigint)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with here as (
    select j.id, j.level, j.city_id from jurisdictions_at(p_lat, p_lng) j
  ),
  w as (
    select id from here where level = 'ward' and city_id = p_city_id
    order by id limit 1
  ),
  up as (
    select a.id, a.level, t.depth from jurisdiction_tree t
    join jurisdictions a on a.id = t.ancestor_id
    where t.descendant_id = (select id from w)
  )
  select
    (select id from w),
    coalesce((select id from up where level = 'zone' order by depth limit 1),
             (select id from here where level = 'zone' and (city_id is null or city_id = p_city_id) order by id limit 1)),
    coalesce((select id from up where level = 'ulb' order by depth limit 1),
             (select id from here where level = 'ulb' and (city_id is null or city_id = p_city_id) order by id limit 1)),
    coalesce((select id from up where level = 'district' order by depth limit 1),
             (select id from here where level = 'district' order by id limit 1));
$$;

-- Used by the form, write triggers and the maintenance audit. Only coverage
-- and availability are exposed to clients, never the underlying ward table.
create function city_location_status(p_city_id int, p_lat double precision, p_lng double precision)
returns text language sql stable security definer set search_path = public, extensions
as $$
  select case
    when not exists (select from cities where id = p_city_id) then 'city_missing'
    when not exists (select from jurisdictions where city_id = p_city_id and level = 'ward'
                     and geom is not null and not ST_IsEmpty(geom) and ST_IsValid(geom))
      then 'boundary_missing'
    when p_lat is null or p_lng is null or not (p_lat between -90 and 90 and p_lng between -180 and 180)
      then 'invalid_coordinates'
    when not exists (select from jurisdictions j where j.city_id = p_city_id and j.level = 'ward'
                     and ST_Covers(j.geom, ST_SetSRID(ST_Point(p_lng, p_lat),4326)) and ST_IsValid(j.geom))
      then 'outside'
    when not (select is_active from cities where id = p_city_id) then 'city_inactive'
    else 'inside' end;
$$;

create function require_city_location(p_city_id int, p_lat double precision, p_lng double precision)
returns void language plpgsql stable set search_path = public as $$
declare reason text := city_location_status(p_city_id,p_lat,p_lng);
begin
  if reason <> 'inside' then
    raise exception using errcode = 'PT422', message = reason;
  end if;
end $$;

create function enforce_city_location() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform require_city_location(new.city_id, new.lat, new.lng);
  if tg_table_name = 'spots' or tg_table_name = 'missed_collections' then
    if tg_table_name = 'spots' then
      select ward_id into new.jurisdiction_id from hierarchy_for_point(new.city_id,new.lat,new.lng);
    else
      select ward_id into new.ward_id from hierarchy_for_point(new.city_id,new.lat,new.lng);
    end if;
  end if;
  return new;
end $$;

create trigger reports_boundary before insert or update of city_id, lat, lng on reports
for each row execute function enforce_city_location();
create trigger spots_boundary before insert or update of city_id, lat, lng on spots
for each row execute function enforce_city_location();
create trigger missed_boundary before insert or update of city_id, lat, lng, ward_id on missed_collections
for each row execute function enforce_city_location();

-- A report correction must keep its spot history geographically consistent.
create function check_report_spot() returns trigger language plpgsql security definer
set search_path = public, extensions as $$
begin
  if not exists (select from spots s where s.id = new.spot_id and s.city_id = new.city_id
                 and ST_DWithin(s.geog, ST_SetSRID(ST_Point(new.lng,new.lat),4326)::geography,spot_match_radius_m()))
  then raise exception 'Location correction requires a matching spot in the selected city' using errcode = 'PT422';
  end if;
  return new;
end $$;
create trigger reports_verify_spot before update of spot_id, city_id, lat, lng on reports
for each row execute function check_report_spot();

create trigger reports_update_hierarchy before update of city_id, lat, lng on reports
for each row execute function reports_set_hierarchy();

create or replace function link_report_jurisdictions() returns trigger language plpgsql
security definer set search_path = public, extensions as $$
begin
  if tg_op = 'UPDATE' then delete from report_jurisdictions where report_id = new.id; end if;
  insert into report_jurisdictions(report_id,jurisdiction_id)
  select new.id, j.id from jurisdictions_at(new.lat,new.lng) j
  where (j.level = 'ward' and j.id = new.ward_id)
     or (j.level <> 'ward' and (j.city_id is null or j.city_id = new.city_id));
  return new;
end $$;
create trigger reports_relink after update of city_id, lat, lng on reports
for each row execute function link_report_jurisdictions();

alter policy "anon can insert reports" on reports with check (
  photo_url like '%/storage/v1/object/public/report-photos/%'
  and (thumb_url is null or thumb_url like '%/storage/v1/object/public/report-photos/%')
  and category in ('garbage_pile','overflowing_bin','debris','dead_animal','burning_waste','other')
  and city_location_status(city_id,lat,lng) = 'inside'
);

drop function report_missed_collection(double precision,double precision,date,text);
create or replace function report_missed_collection(
  p_city_id int, p_lat double precision, p_lng double precision, p_for_date date, p_fingerprint text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ward bigint;
  v_ward_name text;
  v_today date := india_today();
  v_day_start timestamptz := v_today::timestamp at time zone 'Asia/Kolkata';
  v_count int;
begin
  if p_fingerprint is null or char_length(p_fingerprint) not between 8 and 64 then
    raise exception 'fingerprint is required' using errcode = '22023';
  end if;
  if p_for_date is null or p_for_date not in (v_today, v_today - 1) then
    raise exception 'date_not_allowed' using errcode = 'PT422', detail = 'Only today or yesterday.';
  end if;

  perform require_city_location(p_city_id, p_lat, p_lng);
  select h.ward_id into v_ward from hierarchy_for_point(p_city_id, p_lat, p_lng) h;
  select name into v_ward_name from jurisdictions where id = v_ward;

  perform pg_advisory_xact_lock(hashtext('missed:' || p_fingerprint));
  if exists (select 1 from missed_collections
             where fingerprint = p_fingerprint and ward_id = v_ward and for_date = p_for_date) then
    return json_build_object('status', 'already_reported', 'ward_name', v_ward_name, 'for_date', p_for_date);
  end if;
  select count(*) into v_count from missed_collections
  where fingerprint = p_fingerprint and created_at >= v_day_start;
  if v_count >= missed_collection_daily_limit() then
    raise exception 'daily_limit_reached' using errcode = 'PT429';
  end if;

  insert into missed_collections (city_id, ward_id, lat, lng, for_date, fingerprint)
  values (p_city_id, v_ward, p_lat, p_lng, p_for_date, p_fingerprint);
  return json_build_object('status', 'recorded', 'ward_name', v_ward_name, 'for_date', p_for_date);
end $$;

revoke all on function require_city_location(int,double precision,double precision), enforce_city_location(),
  check_report_spot(), city_location_status(int,double precision,double precision),
  report_missed_collection(int,double precision,double precision,date,text) from public, anon, authenticated;
grant execute on function city_location_status(int,double precision,double precision) to anon, authenticated;
grant execute on function report_missed_collection(int,double precision,double precision,date,text) to anon;
reset search_path;
