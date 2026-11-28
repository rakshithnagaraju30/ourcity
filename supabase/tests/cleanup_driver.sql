\set ON_ERROR_STOP on
begin;
set local search_path = public,extensions;

create function pg_temp.check_driver(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Failed: %',label; end if;
end $$;
create function pg_temp.expect_driver_error(stmt text,wanted text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'Expected SQLSTATE %',wanted;
exception when others then
  if sqlstate <> wanted then raise; end if;
end $$;

insert into cities(id,slug,name,center_lat,center_lng,is_active)
values (-110,'driver-fixture','Driver test',10.01,10.01,true),
       (-111,'driver-fixture-other','Other test city',10.01,10.01,true);
insert into jurisdictions(id,level,code,name,zone,city_id,geom) overriding system value values
 (-1101,'ward','1','Common name','North',-110,ST_Multi(ST_MakeEnvelope(10,10,10.015,10.03,4326))),
 (-1102,'ward','2','Common name','South',-110,ST_Multi(ST_MakeEnvelope(10.015,10,10.03,10.03,4326))),
 (-1103,'ward','1','Other city ward',null,-111,ST_Multi(ST_MakeEnvelope(10,10,10.03,10.03,4326)));

insert into reports(id,city_id,lat,lng,category,photo_url,created_at,severity,moderation_status) values
 ('00000000-dddd-4000-8000-000000000001',-110,10.01,10.01,'garbage_pile','http://x/before.jpg',now()-interval '4 days',4,'approved'),
 ('00000000-dddd-4000-8000-000000000002',-110,10.01001,10.01,'garbage_pile','http://x/before2.jpg',now()-interval '3 days',2,'approved'),
 ('00000000-dddd-4000-8000-000000000003',-110,10.01,10.02,'debris','http://x/near.jpg',now()-interval '2 hours',1,'approved'),
 ('00000000-dddd-4000-8000-000000000004',-111,10.01,10.02,'debris','http://x/other.jpg',now()-interval '1 hour',2,'approved'),
 ('00000000-dddd-4000-8000-000000000005',-110,10.014,10.013,'debris','http://x/hidden.jpg',now()-interval '1 hour',2,'pending');
update reports set status='in_progress' where id='00000000-dddd-4000-8000-000000000001';

insert into auth.users(id,email) values ('00000000-dddd-4000-8000-000000000010','driver-fixture@example.invalid'),
 ('00000000-dddd-4000-8000-000000000011','driver-office@example.invalid');
insert into offices(id,city_id,name) overriding system value values (-110,-110,'Driver fixture office');
insert into workers(id,office_id,name,phone,auth_user_id) values
 ('00000000-dddd-4000-8000-000000000012',-110,'Driver fixture','+919999999990','00000000-dddd-4000-8000-000000000010');
insert into office_admins(office_id,auth_user_id,name) values
 (-110,'00000000-dddd-4000-8000-000000000011','Driver fixture office admin');
insert into worker_areas(worker_id,jurisdiction_id) values ('00000000-dddd-4000-8000-000000000012',-1101);

create function pg_temp.send_driver(p_number int,p_report int,p_lat double precision default 10.01,
  p_accuracy real default 9,p_fix_offset interval default interval '0 seconds')
returns uuid language sql as $$
  select driver_submit_cleanup(
    ('00000000-dddd-4000-8000-' || lpad((p_number+100)::text,12,'0'))::uuid,
    ('00000000-dddd-4000-8000-' || lpad(p_report::text,12,'0'))::uuid,
    p_lat,10.01,p_accuracy,clock_timestamp(),clock_timestamp()+p_fix_offset);
$$;

set local role anon;
select pg_temp.check_driver((select count(*)=2 and count(distinct id)=2 from driver_wards(-110)),
  'ward list is city scoped and handles duplicate names');
select pg_temp.check_driver((driver_tasks(-110,-1101,false,null,null)->>'total')::int=1,
  'home groups observations, retains in-progress and hides moderation queue');
select pg_temp.check_driver(driver_tasks(-110,-1101,false,null,null)->'items'->0->>'severity'='4',
  'the higher-severity observation represents the spot');
select pg_temp.check_driver((driver_tasks(-110,-1101,true,10.01,10.01)->>'total')::int=1,
  'nearby excludes the home ward and other cities');
select pg_temp.check_driver((driver_tasks(-110,-1101,true,11,10.01)->>'total')::int=0,
  'nearby enforces radius');
select pg_temp.check_driver((driver_tasks(-110,-1102,true,10.01,10.03)->>'total')::int=1,
  'nearby works starting in a different ward');
select pg_temp.check_driver((driver_tasks(-110,-1103,false,null,null)->>'total')::int=0,
  'invalid city/ward pair is rejected');
select pg_temp.expect_driver_error('select pg_temp.send_driver(1,1)','42501');
select pg_temp.expect_driver_error('select * from clearance_votes','42501');
select pg_temp.expect_driver_error($q$
  insert into storage.objects(bucket_id,name) values ('report-photos','clearances/unowned.jpg')
$q$,'42501');

reset role;
select set_config('request.jwt.claims','{"sub":"00000000-dddd-4000-8000-000000000010","role":"authenticated"}',true);
set local role authenticated;
select pg_temp.check_driver(driver_context()->'wards'='[-1101]'::jsonb,'worker context includes authorised ward IDs');
select pg_temp.check_driver(driver_can_clean('00000000-dddd-4000-8000-000000000001') and
  not driver_can_clean('00000000-dddd-4000-8000-000000000003'),'ward preference cannot substitute for assignment');
select pg_temp.expect_driver_error('select pg_temp.send_driver(1,1)','PT422');
insert into storage.objects(bucket_id,name,owner_id)
select 'report-photos','clearances/00000000-dddd-4000-8000-000000000010/00000000-dddd-4000-8000-' ||
  lpad((100+n)::text,12,'0') || '.jpg','00000000-dddd-4000-8000-000000000010'
from generate_series(1,4) n;
select pg_temp.expect_driver_error('select pg_temp.send_driver(1,3)','42501');
select pg_temp.expect_driver_error('select pg_temp.send_driver(1,1,10.015)','PT422');
select pg_temp.expect_driver_error('select pg_temp.send_driver(1,1,10.01,500)','PT422');
select pg_temp.expect_driver_error($q$select pg_temp.send_driver(1,1,10.01,8,interval '-1 minute')$q$,'PT422');
select pg_temp.check_driver(pg_temp.send_driver(1,1)='00000000-dddd-4000-8000-000000000101',
  'eligible proof is acknowledged');
select pg_temp.check_driver(pg_temp.send_driver(1,1)='00000000-dddd-4000-8000-000000000101' and
  (driver_context()->>'submitted_today')::int=1,'same submission ID does not double count');
select pg_temp.expect_driver_error('select pg_temp.send_driver(2,2)','PT409');
select pg_temp.check_driver(not may_remove_driver_upload(
  'clearances/00000000-dddd-4000-8000-000000000010/00000000-dddd-4000-8000-000000000101.jpg',
  '00000000-dddd-4000-8000-000000000010'),'accepted evidence is protected from deletion');
select pg_temp.check_driver(may_remove_driver_upload(
  'clearances/00000000-dddd-4000-8000-000000000010/00000000-dddd-4000-8000-000000000102.jpg',
  '00000000-dddd-4000-8000-000000000010'),'unreferenced proof can be removed by its owner');
reset role;
set local role anon;
select pg_temp.check_driver((driver_tasks(-110,-1101,false,null,null)->>'total')::int=0,'resolved spot leaves driver list');
select pg_temp.check_driver(public_clearance_review('00000000-dddd-4000-8000-000000000002')->>'status'='pending',
  'related public reports see the pending clearance');
select pg_temp.check_driver((select status='cleared' and after_photo_url like '%000000000101.jpg'
  from get_report_detail('00000000-dddd-4000-8000-000000000001')),'public detail exposes proof and resolved status');
select pg_temp.check_driver(vote_clearance('00000000-dddd-4000-8000-000000000101','fixture-device-1',false,'still_present')='pending',
  'one complaint leaves the clearance pending');
select pg_temp.check_driver(vote_clearance('00000000-dddd-4000-8000-000000000101','fixture-device-1',false,'partial')='pending',
  'same device cannot vote twice');
select pg_temp.check_driver(vote_clearance('00000000-dddd-4000-8000-000000000101','fixture-device-2',false,'unclear','Example')='rejected',
  'second complaint reopens the spot');
select pg_temp.check_driver((driver_tasks(-110,-1101,false,null,null)->>'total')::int=1,'reopened spot returns once');
select pg_temp.check_driver(public_clearance_review('00000000-dddd-4000-8000-000000000002')->>'status'='rejected',
  'reopened report shows previous rejection');

reset role;
set local role authenticated;
select pg_temp.check_driver((select count(*)=0 from office_clearance_complaints(array['00000000-dddd-4000-8000-000000000101'::uuid])),
  'worker cannot see citizen complaints');
select pg_temp.check_driver(pg_temp.send_driver(3,1)='00000000-dddd-4000-8000-000000000103','reopened spot accepts fresh evidence');
reset role;
set local role anon;
select pg_temp.check_driver(vote_clearance('00000000-dddd-4000-8000-000000000103','fixture-device-1',true)='pending','one positive leaves pending');
select pg_temp.check_driver(vote_clearance('00000000-dddd-4000-8000-000000000103','fixture-device-2',true)='verified','two positives verify');

reset role;
select set_config('request.jwt.claims','{"sub":"00000000-dddd-4000-8000-000000000011","role":"authenticated"}',true);
set local role authenticated;
select pg_temp.check_driver((select count(*)=2 from office_clearance_complaints(array['00000000-dddd-4000-8000-000000000101'::uuid])),
  'office sees both complaint reasons without fingerprints');
select pg_temp.check_driver(review_clearance('00000000-dddd-4000-8000-000000000103',false)='rejected',
  'office can reject a community-verified clearance');
reset role;
update workers set is_active=false where auth_user_id='00000000-dddd-4000-8000-000000000010';
select set_config('request.jwt.claims','{"sub":"00000000-dddd-4000-8000-000000000010","role":"authenticated"}',true);
set local role authenticated;
select pg_temp.expect_driver_error('select pg_temp.send_driver(4,1)','42501');
reset role;
select pg_temp.check_driver((select count(*)=2 from clearances c
 where c.report_id='00000000-dddd-4000-8000-000000000001' and c.review_status='rejected' and c.after_photo_url is not null),
 'rejected evidence is retained in the shared clearance history');
select pg_temp.check_driver((select reopened_count=2 and photo_url='http://x/before.jpg'
 from reports where id='00000000-dddd-4000-8000-000000000001'),
 'both reopens count and original photo is preserved');
rollback;
