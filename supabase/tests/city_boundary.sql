\set ON_ERROR_STOP on
begin;
set local search_path = public,extensions;
create function pg_temp.check_result(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Failed: %', label; end if;
end $$;
insert into cities(id,slug,name,center_lat,center_lng,is_active)
values (-101,'boundary-test-a','Boundary A',0,0,true),(-102,'boundary-test-b','Boundary B',0,0,true),
       (-103,'boundary-test-empty','Boundary Empty',0,0,true);
insert into jurisdictions(level,code,name,city_id,geom) values
 ('ward','A','A',-101,ST_GeomFromText('MULTIPOLYGON(((0 0,5 0,5 2,2 2,2 5,0 5,0 0),(0.5 0.5,1 0.5,1 1,0.5 1,0.5 0.5)),((8 8,9 8,9 9,8 9,8 8)))',4326)),
 ('ward','B','B',-102,ST_Multi(ST_MakeEnvelope(5,0,7,3,4326)));
select pg_temp.check_result(city_location_status(-101,lat,lng)=expected,label)
from (values (1,1.5,'inside','interior'),(0,2,'inside','outer edge'),(0.5,0.7,'inside','hole edge'),
 (8.5,8.5,'inside','second polygon'),(0.7,0.7,'outside','hole'),(4,4,'outside','concavity'),
 (1,6,'outside','other active city'),(9,20,'outside','outside extent'),(91,0,'invalid_coordinates','range')
) cases(lat,lng,expected,label);
select pg_temp.check_result(city_location_status(-103,0,0)='boundary_missing','missing geometry');
select pg_temp.check_result(city_location_status(-102,1,6)='inside','same point when citizen chooses B');
select pg_temp.check_result(city_location_status(-101,'NaN',1)='invalid_coordinates','NaN');
select pg_temp.check_result(city_location_status(-999,0,0)='city_missing','missing city');
update cities set is_active=false where id=-102;
select pg_temp.check_result(city_location_status(-102,1,6)='city_inactive','inactive city');
update cities set is_active=true where id=-102;

-- PostgREST performs these operations as anon. Exercise the same SQL role and claims.
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$ begin
  begin
    insert into reports(city_id,lat,lng,category,photo_url,fingerprint)
    values(-101,0.7,0.7,'garbage_pile','https://x/storage/v1/object/public/report-photos/test','boundary-test-device');
    raise exception 'Anonymous insert accepted a hole';
  exception when sqlstate 'PT422' then if sqlerrm <> 'outside' then raise; end if; end;
  begin
    perform report_missed_collection(-101,1,6,india_today(),'boundary-test-device');
    raise exception 'Missed collection switched cities';
  exception when sqlstate 'PT422' then if sqlerrm <> 'outside' then raise; end if; end;
end $$;
insert into reports(id,city_id,lat,lng,category,photo_url,fingerprint) values
 ('00000000-aaaa-4000-8000-000000000001',-101,1,5,'garbage_pile','https://x/storage/v1/object/public/report-photos/test','boundary-test-device'),
 ('00000000-aaaa-4000-8000-000000000002',-102,1,5,'garbage_pile','https://x/storage/v1/object/public/report-photos/test','boundary-test-device');
reset role;
select set_config('request.jwt.claims','',true);
select pg_temp.check_result(count(distinct spot_id)=2 and count(distinct ward_id)=2,'shared edge: city-specific spots and wards')
from reports where city_id in (-101,-102);
do $$ begin
  begin
    update reports set lat=4,lng=4 where city_id=-101;
    raise exception 'Invalid report update accepted';
  exception when sqlstate 'PT422' then if sqlerrm <> 'outside' then raise; end if; end;
end $$;

-- Simulate an earlier boundary by dropping the detached island after insertion.
insert into reports(id,city_id,lat,lng,category,photo_url)
values ('00000000-aaaa-4000-8000-000000000003',-101,8.5,8.5,'garbage_pile','https://example.invalid/old-photo');
-- A second pair shares a spot anchored a few metres outside a revised
-- boundary. Its in-boundary report and route identity must survive.
insert into reports(id,city_id,lat,lng,category,photo_url) values
 ('00000000-aaaa-4000-8000-000000000004',-101,8.25,8.49995,'garbage_pile','https://example.invalid/out'),
 ('00000000-aaaa-4000-8000-000000000005',-101,8.25,8.50005,'garbage_pile','https://example.invalid/in');
create temp table retained_anchor as select spot_id from reports where id='00000000-aaaa-4000-8000-000000000005';
insert into route_items(spot_id,due_date,state,proof_photo_url)
select spot_id,current_date,'done','https://example.invalid/proof' from reports where id='00000000-aaaa-4000-8000-000000000003';
create temp table evidence as select id from route_items where proof_photo_url='https://example.invalid/proof';
insert into clear_votes(route_item_id,fingerprint,is_clean) select id,'boundary-voter',true from evidence;
update jurisdictions set geom=ST_Multi(ST_Union(ST_GeometryN(geom,1),ST_MakeEnvelope(8.5,8,9,8.3,4326))) where city_id=-101;
create temp table expected_invalid as select id,spot_id from reports where city_id=-101 and lat=8.5;
\set in_boundary_test true
\set apply true
\ir ../../scripts/boundary_cleanup.sql
select pg_temp.check_result(not exists(select from reports join expected_invalid using(id)), 'removed invalid report');
select pg_temp.check_result(not exists(select from spots s join expected_invalid e on s.id=e.spot_id), 'removed invalid spot');
select pg_temp.check_result(count(*)=3,'preserved edge and shared-spot reports') from reports where city_id in (-101,-102);
select pg_temp.check_result(exists(select from boundary_archive.rows where entity='reports' and record->>'id'=(select id::text from expected_invalid)), 'archive');
select pg_temp.check_result(exists(select from spots s join retained_anchor a on a.spot_id=s.id
  where s.lng=8.50005 and times_reported=1),'shared anchor repaired and report count recalculated');
select pg_temp.check_result(exists(select from route_items r join evidence using(id)
  join clear_votes v on v.route_item_id=r.id where r.spot_id is null and r.proof_photo_url is not null),
  'retained route evidence and verification');
create temp table archive_size as select count(*) n from boundary_archive.rows;
\ir ../../scripts/boundary_cleanup.sql
select pg_temp.check_result(count(*)=(select n from archive_size),'rerun archives no additional rows') from boundary_archive.rows;
rollback;
\echo City boundary and cleanup tests passed.
