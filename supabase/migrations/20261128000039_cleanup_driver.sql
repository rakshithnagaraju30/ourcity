set search_path = public, extensions;

create index reports_open_geog_idx on reports using gist ((geom::geography))
  where moderation_status = 'approved' and status in ('open', 'in_progress');

create function driver_wards(p_city_id int)
returns table (id bigint, name text, code text, zone text)
language sql stable security definer set search_path = public as $$
  select j.id, j.name, j.code, j.zone from jurisdictions j join cities c on c.id = j.city_id
  where c.is_active and c.id = p_city_id and j.level = 'ward' and j.geom is not null
  order by j.name, j.code, j.id;
$$;

create function driver_nearby_radius_m() returns int
language sql stable set search_path = public as $$ select 3000 $$;

create function driver_tasks(p_city_id int, p_ward_id bigint, p_nearby boolean,
  p_lat double precision, p_lng double precision, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = public, extensions as $$
  with point as (
    select case when p_lat between -90 and 90 and p_lng between -180 and 180
      then ST_SetSRID(ST_Point(p_lng,p_lat),4326)::geography end as location
  ), candidates as (
    select r from reports r
    where not p_nearby and r.city_id = p_city_id and r.ward_id = p_ward_id
      and r.moderation_status = 'approved' and r.status in ('open','in_progress')
    union all
    select r from reports r cross join point
    where p_nearby and r.city_id = p_city_id and r.ward_id <> p_ward_id
      and r.moderation_status = 'approved' and r.status in ('open','in_progress')
      and ST_DWithin(r.geom::geography, point.location, driver_nearby_radius_m())
      and not exists (select from reports home where home.spot_id = r.spot_id
        and home.city_id = p_city_id and home.ward_id = p_ward_id
        and home.status in ('open','in_progress') and home.moderation_status = 'approved')
  ), eligible as (
    select r.id, r.spot_id, r.lat, r.lng, r.photo_url, r.thumb_url, r.landmark, r.area_name,
      r.category, r.severity, r.status, r.created_at, r.sla_due_at, j.name as ward_name, j.code as ward_code,
      ST_Distance(r.geom::geography, point.location) as distance_m,
      coalesce(r.spot_id,r.id) as task_id
    from (select (candidate.r).* from candidates candidate) r
    join jurisdictions j on j.id = r.ward_id and j.city_id = r.city_id and j.level = 'ward'
    cross join point
    where exists (select from driver_wards(p_city_id) w where w.id = p_ward_id)
  ), tasks as (
    select distinct on (task_id) * from eligible
    order by task_id, case when p_nearby then distance_m end nulls last,
      severity desc, (sla_due_at < now()) desc nulls last, created_at, id
  ), page as (
    select t.*, row_number() over (order by
      case when p_nearby then distance_m end nulls last, severity desc,
      (sla_due_at < now()) desc nulls last, distance_m nulls last, created_at, id) as position
    from tasks t
    order by position offset greatest(p_offset,0) limit 25
  )
  select jsonb_build_object('total', (select count(*) from tasks),
    'items', coalesce((select jsonb_agg(to_jsonb(page) order by position) from page), '[]'::jsonb));
$$;

create function driver_spot(p_report_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(d) || jsonb_build_object('task_id',coalesce(r.spot_id,r.id),
    'ward_code',j.code,'ward_name',j.name,'observations',s.times_reported,'chronic',coalesce(s.is_chronic,false))
  from get_report_detail(p_report_id) d join reports r on r.id = d.id
  left join jurisdictions j on j.id = r.ward_id left join spots s on s.id = r.spot_id;
$$;

create function driver_proof_accuracy_m() returns int
language sql stable set search_path = public as $$ select 35 $$;

create function driver_context()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('worker_id', my_worker_id(),
    'wards', coalesce((select jsonb_agg(w) from my_ward_ids() w), '[]'::jsonb),
    'vehicles', my_vehicle_today(), 'proof_radius_m', proof_radius_m(),
    'proof_accuracy_m', driver_proof_accuracy_m(),
    'submitted_today', (select count(*) from clearances c where c.worker_id = my_worker_id()
      and c.created_at >= (india_today()::timestamp at time zone 'Asia/Kolkata')));
$$;

create function driver_can_clean(p_report_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select worker_can_see_report(p_report_id) and exists (
    select from reports where id = p_report_id and moderation_status = 'approved'
      and status in ('open','in_progress'));
$$;

alter table clearances add column proof_accuracy_m real;

-- Share the lock and status check between direct worker-web inserts and the native RPC.
create or replace function clearances_check()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare r reports;
begin
  select * into r from reports where id = new.report_id;
  if r.spot_id is not null then
    perform 1 from spots where id = r.spot_id for update;
  end if;
  select * into r from reports where id = new.report_id for update;
  if not found or r.moderation_status <> 'approved' or not worker_can_see_report(new.report_id)
     or new.worker_id is distinct from my_worker_id() then
    raise exception 'cleanup_not_authorized' using errcode = '42501';
  end if;
  if r.status not in ('open','in_progress') then
    raise exception 'already_cleared' using errcode = 'PT409';
  end if;
  if new.after_photo_url not like '%/storage/v1/object/public/report-photos/%' then
    raise exception 'photo_not_from_storage' using errcode = 'PT400';
  end if;
  if new.lat is null or new.lng is null or not (new.lat between -90 and 90 and new.lng between -180 and 180) then
    raise exception 'invalid_coordinates' using errcode = 'PT422';
  end if;
  new.distance_from_report_m := ST_Distance(r.geom::geography,
    ST_SetSRID(ST_Point(new.lng,new.lat),4326)::geography);
  if new.distance_from_report_m > proof_radius_m() then
    raise exception 'proof_too_far' using errcode = 'PT422';
  end if;
  if new.proof_accuracy_m is null then
    new.captured_at := least(now(), greatest(new.captured_at, now() - interval '2 days'));
  elsif not (new.proof_accuracy_m > 0 and new.proof_accuracy_m <= driver_proof_accuracy_m())
      or new.captured_at is null or new.captured_at > now() + interval '1 minute'
      or new.captured_at < now() - interval '2 days' or new.captured_at < r.created_at
      or exists (select from clearances c join reports prior on prior.id = c.report_id
        where (prior.id = r.id or prior.spot_id = r.spot_id) and
          greatest(c.captured_at,c.reviewed_at) >= new.captured_at)
      or exists (select from reports newer where newer.spot_id = r.spot_id
        and newer.status <> 'cleared' and newer.moderation_status = 'approved'
        and newer.created_at > new.captured_at + interval '1 minute') then
    raise exception 'proof_needs_recapture' using errcode = 'PT422';
  end if;
  new.created_at := now();
  new.review_status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.worker_seen_at := null;
  return new;
end $$;

-- Reserve a deterministic proof object per authenticated user/submission.
alter policy "workers upload clearance photos" on storage.objects with check (
  bucket_id = 'report-photos' and (storage.foldername(name))[1] = 'clearances'
  and public.my_worker_id() is not null
  and (cardinality(storage.foldername(name)) = 1
       or (cardinality(storage.foldername(name)) = 2
           and (storage.foldername(name))[2] = auth.uid()::text
           and storage.filename(name) ~ '^[a-f0-9-]{36}\.jpg$')));
alter policy "anon can upload report photos" on storage.objects with check (
  bucket_id = 'report-photos' and (storage.foldername(name))[1] is distinct from 'clearances');

-- An owner can remove a definitively failed upload. Successful and rejected
-- clearance evidence is retained, including after an office photo redaction.
create function may_remove_driver_upload(p_name text,p_owner text)
returns boolean language plpgsql volatile security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or p_owner is distinct from auth.uid()::text
    or p_name !~ ('^clearances/' || auth.uid() || '/[a-f0-9-]{36}\.jpg$') then return false; end if;
  begin
    v_id := split_part(storage.filename(p_name),'.',1)::uuid;
  exception when invalid_text_representation then return false;
  end;
  perform pg_advisory_xact_lock(hashtextextended(v_id::text,0));
  return not exists (select from clearances where id = v_id);
end $$;
revoke all on function may_remove_driver_upload(text,text) from public, anon;
grant execute on function may_remove_driver_upload(text,text) to authenticated;
create policy "driver reads own removable upload" on storage.objects for select to authenticated
  using (bucket_id = 'report-photos' and public.may_remove_driver_upload(name,owner_id));
create policy "driver removes own orphan upload" on storage.objects for delete to authenticated
  using (bucket_id = 'report-photos' and public.may_remove_driver_upload(name,owner_id));

create function driver_submit_cleanup(p_id uuid, p_report_id uuid,
  p_lat double precision, p_lng double precision, p_accuracy real, p_captured_at timestamptz,
  p_fix_at timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_worker uuid := my_worker_id();
  v_path text := 'clearances/' || auth.uid() || '/' || p_id || '.jpg';
  v_existing clearances;
begin
  if v_worker is null or p_id is null then
    raise exception 'cleanup_not_authorized' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  select * into v_existing from clearances where id = p_id;
  if found then
    if v_existing.worker_id = v_worker and v_existing.report_id = p_report_id then return p_id; end if;
    raise exception 'submission_conflict' using errcode = 'PT409';
  end if;
  if p_accuracy is null or not (p_accuracy > 0 and p_accuracy <= driver_proof_accuracy_m())
     or p_captured_at is null or p_fix_at is null
     or abs(extract(epoch from p_captured_at - p_fix_at)) > 30 then
    raise exception 'proof_needs_recapture' using errcode = 'PT422';
  end if;
  if not exists (select from storage.objects where bucket_id = 'report-photos'
    and name = v_path and owner_id = auth.uid()::text) then
    raise exception 'cleanup_photo_missing' using errcode = 'PT422';
  end if;
  insert into clearances (id,report_id,worker_id,after_photo_url,lat,lng,captured_at,proof_accuracy_m)
  values (p_id,p_report_id,v_worker,'/storage/v1/object/public/report-photos/' || v_path,
    p_lat,p_lng,p_captured_at,p_accuracy);
  return p_id;
end $$;

revoke all on function driver_wards(int), driver_tasks(int,bigint,boolean,double precision,double precision,int),
  driver_spot(uuid), driver_context(), driver_can_clean(uuid),
  driver_submit_cleanup(uuid,uuid,double precision,double precision,real,timestamptz,timestamptz)
  from public, anon, authenticated;
grant execute on function driver_wards(int), driver_tasks(int,bigint,boolean,double precision,double precision,int),
  driver_spot(uuid) to anon, authenticated;
grant execute on function driver_context(), driver_can_clean(uuid),
  driver_submit_cleanup(uuid,uuid,double precision,double precision,real,timestamptz,timestamptz)
  to authenticated;

reset search_path;
