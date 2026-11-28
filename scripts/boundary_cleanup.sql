-- Run via psql. Dry run by default. The operator wrapper selects the target.
\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply false
\endif
\if :{?in_boundary_test}
\else
\if :apply
select :'HOST' in ('127.0.0.1','localhost','::1') and :'PORT' = '55322' as local_database \gset
\if :local_database
\else
\if :{?confirm_cloud_host}
select :'confirm_cloud_host' = :'HOST' as confirmed_target \gset
\else
\set confirmed_target false
\endif
\if :confirmed_target
\else
do $$ begin raise exception 'Explicit cloud confirmation of the database hostname is required'; end $$;
\endif
\endif
\endif
begin isolation level repeatable read;
\endif
set local search_path = public, extensions;
select to_regclass('public.clearance_votes') is not null as has_clearance_votes \gset
\if :apply
lock table reports, spots, cities, jurisdictions, report_jurisdictions, report_seen,
  clearances, clearance_issues, report_assignments, photo_redactions, route_items, clear_votes
  in share row exclusive mode;
\if :has_clearance_votes
lock table clearance_votes in share row exclusive mode;
\endif
\endif

create temp table audit on commit drop as
select x.*, c.name as city, city_location_status(x.city_id,x.lat,x.lng) as reason
from (
  select 'reports' as entity,id,city_id,lat,lng from reports
  union all select 'spots',id,city_id,lat,lng from spots
) x left join cities c on c.id=x.city_id;
select city,entity,reason,count(*) from audit group by 1,2,3 order by 1,2,3;
select city,entity,id,lat,lng,reason from audit where reason not in ('inside','city_inactive') order by 1,2,3;

create temp view bad_reports as select id from audit where entity='reports' and reason in ('outside','invalid_coordinates');
create temp view bad_spots as select id from audit where entity='spots' and reason in ('outside','invalid_coordinates');
create temp view touched_spots as select id from bad_spots union select spot_id from reports join bad_reports using(id);
create temp view route_dependencies as select ri.* from route_items ri where ri.spot_id in (select id from bad_spots);
\if :has_clearance_votes
create temp view driver_vote_backups as
  select 'clearance_votes' as entity,to_jsonb(v) as record
  from clearance_votes v join clearances c on c.id=v.clearance_id
  where c.report_id in (select id from bad_reports);
\else
create temp view driver_vote_backups as select null::text as entity,null::jsonb as record where false;
\endif
create temp view backups as
  select 'reports' entity,to_jsonb(r) record from reports r join bad_reports using(id)
  union all select 'spots',to_jsonb(s) from spots s join touched_spots using(id)
  union all select 'report_jurisdictions',to_jsonb(x) from report_jurisdictions x where report_id in (select id from bad_reports)
  union all select 'report_seen',to_jsonb(x) from report_seen x where report_id in (select id from bad_reports)
  union all select 'report_assignments',to_jsonb(x) from report_assignments x where report_id in (select id from bad_reports)
  union all select 'clearance_issues',to_jsonb(x) from clearance_issues x where report_id in (select id from bad_reports)
  union all select 'clearances',to_jsonb(x) from clearances x where report_id in (select id from bad_reports)
  union all select 'photo_redactions',to_jsonb(x) from photo_redactions x where report_id in (select id from bad_reports)
  union all select 'route_items',to_jsonb(x) from route_dependencies x
  union all select 'clear_votes',to_jsonb(x) from clear_votes x where route_item_id in (select id from route_dependencies)
  union all select entity,record from driver_vote_backups;
select entity as backup_table,count(*) from backups group by entity order by entity;
select entity, coalesce(record->>'id',record->>'report_id',record->>'route_item_id',record->>'clearance_id') as dependent_id,
  record->>'report_id' as report_id, record->>'spot_id' as spot_id
from backups where entity not in ('reports','spots');
select conrelid::regclass as dependent_table, pg_get_constraintdef(oid) as relationship
from pg_constraint where contype='f' and confrelid in ('reports'::regclass,'spots'::regclass,'clearances'::regclass,'route_items'::regclass);

\if :apply
-- Abort before any deletion if a schema change could cause an unarchived cascade.
do $$ begin
  if exists (select from pg_constraint where contype='f' and confdeltype in ('c','n','d')
    and confrelid in ('reports'::regclass,'spots'::regclass,'clearances'::regclass,'route_items'::regclass)
    and not (confrelid='reports'::regclass and conrelid in ('report_jurisdictions'::regclass,
      'report_seen'::regclass,'report_assignments'::regclass,'photo_redactions'::regclass)
      and pg_get_constraintdef(oid)='FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE'))
  then raise exception 'Unexpected dependent cascade. Review schema before cleanup.'; end if;
  if exists (select from reports r join clearances c on c.id=r.cleared_clearance_id
    where c.report_id in (select id from bad_reports) and r.id not in (select id from bad_reports))
  then raise exception 'Retained report shares a clearance. Review its evidence before cleanup.'; end if;
end $$;

create schema if not exists boundary_archive;
revoke all on schema boundary_archive from public,anon,authenticated;
create table if not exists boundary_archive.rows (
  batch bigint not null, saved_at timestamptz default now(), entity text not null, record jsonb not null
);
revoke all on boundary_archive.rows from public,anon,authenticated;
insert into boundary_archive.rows(batch,entity,record) select txid_current(),entity,record from backups;
create temp table impacted on commit drop as select distinct spot_id from reports join bad_reports using(id);
update reports set cleared_clearance_id=null where id in (select id from bad_reports) and cleared_clearance_id is not null;
delete from clearance_issues where report_id in (select id from bad_reports);
\if :has_clearance_votes
delete from clearance_votes where clearance_id in (select id from clearances where report_id in (select id from bad_reports));
\endif
delete from clearances where report_id in (select id from bad_reports);
delete from reports where id in (select id from bad_reports);

-- Retain the identity and history of a spot supporting a valid report. Use
-- that report as its anchor. Abort on ambiguous legacy cross-city records.
do $$ begin
  if exists (select from bad_spots b join spots s using(id) join reports r on r.spot_id=s.id
    where r.city_id is distinct from s.city_id or city_location_status(r.city_id,r.lat,r.lng) <> 'inside')
  then raise exception 'Retained report needs manual review before repairing its spot'; end if;
end $$;
with anchors as (
  select distinct on (r.spot_id) r.spot_id,r.lat,r.lng from reports r
  join bad_spots b on b.id=r.spot_id order by r.spot_id,r.created_at,r.id
)
update spots s set lat=a.lat,lng=a.lng from anchors a where s.id=a.spot_id;

-- Remove a vanished spot from routes without destroying proof or votes.
-- Completed history retains its route-item ID. Pending empty tasks can go.
create temp view empty_bad_spots as select b.id from bad_spots b where not exists (select from reports r where r.spot_id=b.id);
delete from route_items ri where ri.spot_id in (select id from empty_bad_spots)
  and ri.state='pending' and ri.proof_photo_url is null and ri.verification is null
  and not exists (select from clear_votes where route_item_id=ri.id)
  and not exists (select from reports where cleared_item_id=ri.id);
update route_items set spot_id=null where spot_id in (select id from empty_bad_spots);
delete from spots where id in (select id from empty_bad_spots);

with counts as (
  select r.spot_id,count(*) n,min(r.created_at) first_at,max(r.created_at) last_at
  from reports r join impacted i using(spot_id) group by r.spot_id
)
update spots s set times_reported=c.n,first_reported_at=c.first_at,last_reported_at=c.last_at
from counts c where s.id=c.spot_id;
select spot_refresh_cause(s.id) from spots s join impacted i on i.spot_id=s.id;
select refresh_dashboard(),refresh_registry_performance()
where exists (select from bad_reports) or exists (select from bad_spots);
select entity,count(*) as archived from boundary_archive.rows where batch=txid_current() group by entity;
drop view empty_bad_spots, backups, driver_vote_backups, route_dependencies, touched_spots, bad_reports, bad_spots;
drop table impacted, audit;
\if :{?in_boundary_test}
\else
commit;
\endif
\else
rollback;
\endif
