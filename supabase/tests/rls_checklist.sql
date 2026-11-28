-- ============================================================
-- RLS CHECKLIST for the worker / office system. Run before shipping:
--   npm run test:rls            (local)
-- Needs the test data (supabase/seed_ops.sql) and test logins
-- (node scripts/ops_accounts.mjs --local). Everything runs in one
-- transaction and is rolled back: it leaves no data behind.
--
-- Each check acts AS a signed-in user (role authenticated + their JWT
-- subject), exactly what a direct API call would get.
-- ============================================================
\set QUIET on
\set ON_ERROR_STOP off
begin;

create temp table t (n serial, who text, check_name text, ok boolean, detail text);
grant all on t to authenticated;
grant all on sequence t_n_seq to authenticated;
grant all on t to anon;
grant all on sequence t_n_seq to anon;

-- Act as a user (null = signed-in user who is in no table).
create function pg_temp.act(p_auth uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', coalesce(p_auth, '00000000-0000-0000-0000-00000000dead'::uuid), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create function pg_temp.expect(p_who text, p_name text, p_sql text, p_expected bigint) returns void language plpgsql as $$
declare v bigint;
begin
  execute p_sql into v;
  insert into t (who, check_name, ok, detail) values (p_who, p_name, v = p_expected, 'got ' || v || ', want ' || p_expected);
exception when others then
  insert into t (who, check_name, ok, detail) values (p_who, p_name, false, 'error: ' || sqlerrm);
end $$;

create function pg_temp.expect_fail(p_who text, p_name text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    insert into t (who, check_name, ok, detail) values (p_who, p_name, false, 'NOT blocked');
  exception when others then
    insert into t (who, check_name, ok, detail) values (p_who, p_name, true, left(sqlerrm, 60));
  end;
end $$;

-- ---- fixtures (as postgres) ----
create temp table ids as
select
  (select auth_user_id from workers where phone = '+919000000001') as worker_a,
  (select auth_user_id from workers where phone = '+919000000002') as worker_b,
  (select auth_user_id from workers where phone = '+919000000003') as worker_m,
  (select id from workers where phone = '+919000000001') as wid_a,
  (select id from workers where phone = '+919000000002') as wid_b,
  (select id from workers where phone = '+919000000003') as wid_m,
  (select a.auth_user_id from office_admins a join offices o on o.id = a.office_id where o.name = 'Delhi City Office (test)') as admin_delhi,
  (select a.auth_user_id from office_admins a join offices o on o.id = a.office_id where o.name = 'Mumbai K/East Ward Office (test)') as admin_mumbai,
  (select id from offices where name = 'Mumbai K/East Ward Office (test)') as office_mumbai,
  (select jurisdiction_id from worker_areas where worker_id = (select id from workers where phone = '+919000000003') limit 1) as mumbai_ward;
grant select on ids to authenticated;

-- One open report in a ward of A, one of B, one of M.
create temp table rep as
select
  (select r.id from reports r join report_jurisdictions rj on rj.report_id = r.id
   join worker_areas wa on wa.jurisdiction_id = rj.jurisdiction_id
   where wa.worker_id = (select wid_a from ids) and r.status <> 'cleared' and r.moderation_status = 'approved' limit 1) as a_report,
  (select r.id from reports r join report_jurisdictions rj on rj.report_id = r.id
   join worker_areas wa on wa.jurisdiction_id = rj.jurisdiction_id
   where wa.worker_id = (select wid_b from ids) and r.status <> 'cleared' and r.moderation_status = 'approved' limit 1) as b_report;
insert into reports (id, city_id, lat, lng, photo_url, category, status, moderation_status)
select '33333333-3333-3333-3333-333333333333', c.id, ST_Y(p), ST_X(p),
       'http://x/storage/v1/object/public/report-photos/m.webp', 'garbage_pile', 'open', 'approved'
from cities c,
     lateral (select extensions.st_pointonsurface(j.geom) p from jurisdictions j
              join worker_areas wa on wa.jurisdiction_id = j.id and wa.worker_id = (select wid_m from ids) limit 1) x
where c.slug = 'mumbai';
alter table rep add column m_report uuid default '33333333-3333-3333-3333-333333333333';
update rep set m_report = '33333333-3333-3333-3333-333333333333';
grant select on rep to authenticated;
create temp table geo as select lat, lng from reports where id = (select a_report from rep);
grant select on geo to authenticated;
create temp table geob as select lat, lng from reports where id = (select b_report from rep);
grant select on geob to authenticated;

-- ═══ WORKER A ═══
select pg_temp.act((select worker_a from ids));
select pg_temp.expect('worker A', 'sees reports in own wards', $q$select (count(*) > 0)::int from reports where id = (select a_report from rep)$q$, 1);
select pg_temp.expect('worker A', 'reports: zero outside own wards',
  $q$select count(*) from reports r where not exists (select 1 from report_jurisdictions rj where rj.report_id = r.id and rj.jurisdiction_id in (select jurisdiction_id from worker_areas where worker_id = (select wid_a from ids)))$q$, 0);
select pg_temp.expect('worker A', 'reports: B''s report invisible', $q$select count(*) from reports where id = (select b_report from rep)$q$, 0);
select pg_temp.expect('worker A', 'reports: Mumbai report invisible', $q$select count(*) from reports where id = (select m_report from rep)$q$, 0);
select pg_temp.expect('worker A', 'workers: only himself', $q$select count(*) from workers$q$, 1);
select pg_temp.expect('worker A', 'worker_areas: only his own', $q$select count(*) from worker_areas where worker_id <> (select wid_a from ids)$q$, 0);
select pg_temp.expect('worker A', 'offices: only his own', $q$select count(*) from offices$q$, 1);
select pg_temp.expect('worker A', 'office_admins: none', $q$select count(*) from office_admins$q$, 0);
select pg_temp.expect('worker A', 'jurisdictions: only his 3 wards', $q$select count(*) from jurisdictions$q$, 3);
select pg_temp.expect('worker A', 'clearances: none of others', $q$select count(*) from clearances where worker_id <> (select wid_a from ids)$q$, 0);
select pg_temp.expect_fail('worker A', 'cannot clear B''s report (id sent directly)',
  $q$insert into clearances (report_id, worker_id, after_photo_url, lat, lng, captured_at) select b_report, (select wid_a from ids), 'http://x/storage/v1/object/public/report-photos/clearances/x.webp', (select lat from geob), (select lng from geob), now() from rep$q$);
select pg_temp.expect_fail('worker A', 'cannot clear as another worker',
  $q$insert into clearances (report_id, worker_id, after_photo_url, lat, lng, captured_at) select a_report, (select wid_b from ids), 'http://x/storage/v1/object/public/report-photos/clearances/x.webp', (select lat from geo), (select lng from geo), now() from rep$q$);
select pg_temp.expect_fail('worker A', 'clearance > 100 m away rejected',
  $q$insert into clearances (report_id, worker_id, after_photo_url, lat, lng, captured_at) select a_report, (select wid_a from ids), 'http://x/storage/v1/object/public/report-photos/clearances/x.webp', (select lat from geo) + 0.002, (select lng from geo), now() from rep$q$);
select pg_temp.expect('worker A', 'clearance at the spot accepted',
  $q$with i as (insert into clearances (report_id, worker_id, after_photo_url, lat, lng, captured_at) select a_report, (select wid_a from ids), 'http://x/storage/v1/object/public/report-photos/clearances/x.webp', (select lat from geo) + 0.0003, (select lng from geo), now() from rep returning 1) select count(*) from i$q$, 1);
select pg_temp.expect('worker A', '...and the report is now cleared', $q$select count(*) from reports where id = (select a_report from rep) and status = 'cleared' and after_photo_url is not null$q$, 1);
select pg_temp.expect_fail('worker A', 'cannot add a worker', $q$insert into workers (office_id, name, phone) select office_id, 'Fake', '+919999999999' from workers limit 1$q$);
select pg_temp.expect('worker A', 'cannot edit himself (no admin)', $q$with u as (update workers set name = 'HACK' returning 1) select count(*) from u$q$, 0);
select pg_temp.expect_fail('worker A', 'cannot link a login (auth_user_id)', $q$update workers set auth_user_id = null$q$);
select pg_temp.expect_fail('worker A', 'cannot give himself wards', $q$insert into worker_areas (worker_id, jurisdiction_id) select (select wid_a from ids), id from jurisdictions limit 1$q$);
select pg_temp.expect_fail('worker A', 'cannot review clearances', $q$select review_clearance(id, true) from clearances limit 1$q$);
select pg_temp.expect('worker A', 'office overview counts only his area',
  $q$select (office_overview()->>'open_spots')::int - (select count(distinct coalesce(spot_id, id)) from reports where status <> 'cleared')$q$, 0);
reset role;

-- A's clearance id, for the cross-office check below.
create temp table cl as select id from clearances
  where worker_id = (select wid_a from ids) and report_id = (select a_report from rep) and review_status = 'pending';
grant select on cl to authenticated;

-- ═══ WORKER B ═══ (a second worker account)
select pg_temp.act((select worker_b from ids));
select pg_temp.expect('worker B', 'reports: A''s report invisible', $q$select count(*) from reports where id = (select a_report from rep)$q$, 0);
select pg_temp.expect('worker B', 'clearances: A''s invisible', $q$select count(*) from clearances where worker_id = (select wid_a from ids)$q$, 0);
select pg_temp.expect('worker B', 'workers: only himself', $q$select count(*) from workers$q$, 1);
select pg_temp.expect('worker B', 'jurisdictions: only his 3 wards', $q$select count(*) from jurisdictions$q$, 3);
reset role;

-- ═══ DELHI OFFICE ADMIN ═══
select pg_temp.act((select admin_delhi from ids));
select pg_temp.expect('Delhi admin', 'workers: his 2, not Mumbai', $q$select count(*) from workers$q$, 2);
select pg_temp.expect('Delhi admin', 'offices: only his own', $q$select count(*) from offices$q$, 1);
select pg_temp.expect('Delhi admin', 'reports: Mumbai report invisible', $q$select count(*) from reports where id = (select m_report from rep)$q$, 0);
select pg_temp.expect('Delhi admin', 'reports: sees both A and B areas', $q$select count(*) from reports where id in (select a_report from rep union select b_report from rep)$q$, 2);
select pg_temp.expect('Delhi admin', 'clearances: sees A''s', $q$select (count(*) > 0)::int from clearances where worker_id = (select wid_a from ids)$q$, 1);
select pg_temp.expect_fail('Delhi admin', 'cannot add a worker to Mumbai office',
  $q$insert into workers (office_id, name, phone) values ((select office_mumbai from ids), 'Fake', '+919999999998')$q$);
select pg_temp.expect_fail('Delhi admin', 'cannot give A a Mumbai ward',
  $q$insert into worker_areas (worker_id, jurisdiction_id) select wid_a, mumbai_ward from ids$q$);
select pg_temp.expect('Delhi admin', 'cannot edit Mumbai worker', $q$with u as (update workers set name = 'HACK' where id = (select wid_m from ids) returning 1) select count(*) from u$q$, 0);
select pg_temp.expect('Delhi admin', 'can edit own worker', $q$with u as (update workers set name = name where id = (select wid_a from ids) returning 1) select count(*) from u$q$, 1);
select pg_temp.expect('Delhi admin', 'can add own worker', $q$with i as (insert into workers (office_id, name, phone) select office_id, 'New Test', '+919111111111' from offices o, lateral (select o.id as office_id) x where o.name = 'Delhi City Office (test)' returning 1) select count(*) from i$q$, 1);
select pg_temp.expect_fail('Delhi admin', 'cannot assign Mumbai report', $q$insert into report_assignments (report_id, worker_id) select m_report, (select wid_a from ids) from rep$q$);
select pg_temp.expect('Delhi admin', 'can reject a clearance', $q$select (review_clearance(id, false) = 'rejected')::int from cl$q$, 1);
select pg_temp.expect('Delhi admin', '...which reopens the report', $q$select count(*) from reports where id = (select a_report from rep) and status = 'open'$q$, 1);
reset role;

-- ═══ MUMBAI OFFICE ADMIN ═══
select pg_temp.act((select admin_mumbai from ids));
select pg_temp.expect('Mumbai admin', 'workers: only Mumbai', $q$select count(*) from workers$q$, 1);
select pg_temp.expect('Mumbai admin', 'reports: Delhi invisible', $q$select count(*) from reports where id in (select a_report from rep union select b_report from rep)$q$, 0);
select pg_temp.expect('Mumbai admin', 'clearances: Delhi''s invisible', $q$select count(*) from clearances where worker_id in (select wid_a from ids union select wid_b from ids)$q$, 0);
select pg_temp.expect_fail('Mumbai admin', 'cannot review Delhi''s clearance', $q$select review_clearance(id, true) from cl$q$);
reset role;

-- ═══ SIGNED IN, BUT NOT A WORKER (no self-registration) ═══
select pg_temp.act(null);
select pg_temp.expect('stranger', 'reports: none', $q$select count(*) from reports$q$, 0);
select pg_temp.expect('stranger', 'workers: none', $q$select count(*) from workers$q$, 0);
select pg_temp.expect('stranger', 'offices: none', $q$select count(*) from offices$q$, 0);
select pg_temp.expect_fail('stranger', 'cannot insert a clearance',
  $q$insert into clearances (report_id, worker_id, after_photo_url, lat, lng, captured_at) select a_report, (select wid_a from ids), 'http://x/storage/v1/object/public/report-photos/clearances/x.webp', (select lat from geo), (select lng from geo), now() from rep$q$);
reset role;

-- ═══ DEACTIVATION takes effect on the next request ═══
update workers set is_active = false where id = (select wid_b from ids);
select pg_temp.act((select worker_b from ids));
select pg_temp.expect('worker B (deactivated)', 'reports: none now', $q$select count(*) from reports$q$, 0);
select pg_temp.expect('worker B (deactivated)', 'own worker row gone', $q$select count(*) from workers$q$, 0);
reset role;

-- ═══ PUBLIC (anon) is unchanged ═══
set local role anon;
select pg_temp.expect('public', 'still sees approved reports', $q$select (count(*) > 0)::int from reports_in_view(28.4, 76.8, 28.9, 77.4)$q$, 1);
select pg_temp.expect_fail('public', 'cannot read workers', $q$select count(*) from workers$q$);
select pg_temp.expect_fail('public', 'cannot read clearances', $q$select count(*) from clearances$q$);
reset role;

-- ════════════════════════════════════════════
-- AUTHORITY DASHBOARD (/dashboard): city admin, zone admin, reopen history.
-- Logins: node scripts/ops_accounts.mjs --local (dash.delhi@, dash.mumbai.ke@).
-- ════════════════════════════════════════════
select set_config('request.jwt.claims', '', true); -- fixtures below run as postgres, not as the last user
create temp table dash as
select
  (select a.auth_user_id from admins a join auth.users u on u.id = a.auth_user_id where u.email = 'dash.delhi@example.com') as delhi,
  (select a.auth_user_id from admins a join auth.users u on u.id = a.auth_user_id where u.email = 'dash.mumbai.ke@example.com') as mumbai_ke,
  (select a.zone_jurisdiction_id from admins a join auth.users u on u.id = a.auth_user_id where u.email = 'dash.mumbai.ke@example.com') as ke_zone,
  (select id from cities where slug = 'delhi') as delhi_city,
  (select id from cities where slug = 'mumbai') as mumbai_city;
grant select on dash to authenticated;

create temp table ke_wards as select t.descendant_id as ward_id from jurisdiction_tree t join jurisdictions w on w.id = t.descendant_id and w.level = 'ward' where t.ancestor_id = (select ke_zone from dash);
grant select on ke_wards to authenticated;
create temp table delhi_wards as select jurisdiction_id from ward_metrics where city_id = (select delhi_city from dash);
grant select on delhi_wards to authenticated;

-- A Mumbai report OUTSIDE K/East (m_report above is inside it).
insert into reports (id, city_id, lat, lng, photo_url, category, status, moderation_status)
select '44444444-4444-4444-4444-444444444444', (select mumbai_city from dash), ST_Y(p), ST_X(p),
       'http://x/storage/v1/object/public/report-photos/o.webp', 'garbage_pile', 'open', 'approved'
from (select extensions.st_pointonsurface(j.geom) p from jurisdictions j
      where j.city_id = (select mumbai_city from dash) and j.level = 'ward'
        and j.id not in (select ward_id from ke_wards) and j.geom is not null
      order by j.id limit 1) x;
select refresh_dashboard();
create temp table cells as
select (select cell_id from hotspot_cells where '33333333-3333-3333-3333-333333333333'::uuid = any (report_ids)) as cell_in,
       (select cell_id from hotspot_cells where '44444444-4444-4444-4444-444444444444'::uuid = any (report_ids)) as cell_out;
grant select on cells to authenticated;

-- ═══ MUMBAI K/EAST ZONE DASHBOARD ADMIN ═══
select pg_temp.act((select mumbai_ke from dash));
select pg_temp.expect('Mumbai zone admin', 'reports: own-zone report visible', $q$select count(*) from reports where id = '33333333-3333-3333-3333-333333333333'$q$, 1);
select pg_temp.expect('Mumbai zone admin', 'reports: other Mumbai zone invisible', $q$select count(*) from reports where id = '44444444-4444-4444-4444-444444444444'$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'reports: Delhi invisible', $q$select count(*) from reports where city_id = (select delhi_city from dash)$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'dashboard_reports: nothing outside zone', $q$select count(*) from dashboard_reports where ward_id is null or ward_id not in (select ward_id from ke_wards)$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'dashboard_ward_metrics: exactly the zone''s wards', $q$select (count(*) = (select count(*) from ke_wards))::int from dashboard_ward_metrics$q$, 1);
select pg_temp.expect('Mumbai zone admin', 'dashboard_ward_metrics: nothing outside zone', $q$select count(*) from dashboard_ward_metrics where jurisdiction_id not in (select ward_id from ke_wards)$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'dashboard_hotspots: other-zone cell invisible', $q$select count(*) from dashboard_hotspots where cell_id = (select cell_out from cells)$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'dashboard_hotspots: own cell visible', $q$select count(*) from dashboard_hotspots where cell_id = (select cell_in from cells)$q$, 1);
select pg_temp.expect('Mumbai zone admin', 'dashboard_overview: one row, own zone', $q$select count(*) from dashboard_overview where scope_key = 'zone:' || (select ke_zone from dash)$q$, 1);
select pg_temp.expect('Mumbai zone admin', 'jurisdictions: only zone wards', $q$select count(*) from jurisdictions where id not in (select ward_id from ke_wards)$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'representatives: none outside zone', $q$select count(*) from representatives where jurisdiction_id not in (select ward_id from ke_wards)$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'can set cause on own cell', $q$select count(*) from (select set_hotspot_cause((select cell_in from cells), 'route_gap', 'test')) x$q$, 1);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot set cause on other-zone cell', $q$select set_hotspot_cause((select cell_out from cells), 'route_gap', 'hack')$q$);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot read ward_metrics directly', $q$select count(*) from ward_metrics$q$);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot read hotspot_cells directly', $q$select count(*) from hotspot_cells$q$);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot read scope_metrics directly', $q$select count(*) from scope_metrics$q$);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot blur another zone''s photo', $q$select redact_report_photo('44444444-4444-4444-4444-444444444444', 'photo', 'http://x/storage/v1/object/public/report-photos/redacted/x.jpg')$q$);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot insert an admin row', $q$insert into admins (auth_user_id, city_id, scope) values (auth.uid(), (select mumbai_city from dash), 'city')$q$);
reset role;

-- ═══ DELHI CITY DASHBOARD ADMIN ═══
select pg_temp.act((select delhi from dash));
select pg_temp.expect('Delhi city admin', 'reports: Mumbai invisible', $q$select count(*) from reports where id in ('33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444')$q$, 0);
select pg_temp.expect('Delhi city admin', 'dashboard_ward_metrics: all Delhi wards, no others', $q$select (count(*) = (select count(*) from delhi_wards))::int from dashboard_ward_metrics$q$, 1);
select pg_temp.expect('Delhi city admin', 'dashboard_hotspots: no Mumbai cells', $q$select count(*) from dashboard_hotspots where city_id <> (select delhi_city from dash)$q$, 0);
select pg_temp.expect('Delhi city admin', 'dashboard_daily: 30 days', $q$select count(*) from dashboard_daily$q$, 30);
reset role;

-- ═══ OFFICE ADMIN / WORKER / STRANGER: not dashboard admins ═══
select pg_temp.act((select admin_delhi from ids));
select pg_temp.expect('Delhi office admin', 'dashboard_ward_metrics: none', $q$select count(*) from dashboard_ward_metrics$q$, 0);
select pg_temp.expect('Delhi office admin', 'dashboard_overview: none', $q$select count(*) from dashboard_overview$q$, 0);
reset role;
select pg_temp.act((select worker_a from ids));
select pg_temp.expect('worker A', 'dashboard_hotspots: none', $q$select count(*) from dashboard_hotspots$q$, 0);
reset role;
select pg_temp.act(null);
select pg_temp.expect('stranger', 'dashboard_ward_metrics: none', $q$select count(*) from dashboard_ward_metrics$q$, 0);
select pg_temp.expect('stranger', 'my_dashboard_admin: null', $q$select (my_dashboard_admin() is null)::int$q$, 1);
reset role;
set local role anon;
select pg_temp.expect_fail('public', 'cannot read dashboard views', $q$select count(*) from dashboard_ward_metrics$q$);
select pg_temp.expect_fail('public', 'cannot read admins', $q$select count(*) from admins$q$);
reset role;

-- ═══ REOPEN HISTORY (as postgres: the triggers, not RLS) ═══
select set_config('request.jwt.claims', '', true); -- fixtures below run as postgres, not as the last user
update reports set status = 'cleared', cleared_at = now() - interval '2 hours'
where id = '44444444-4444-4444-4444-444444444444';
create temp table first_clear as select first_cleared_at from reports where id = '44444444-4444-4444-4444-444444444444';
select pg_temp.expect('reopen', 'clearing sets first_cleared_at', $q$select count(*) from first_clear where first_cleared_at is not null$q$, 1);
-- (b) a new report 20 m away reopens the original
insert into reports (city_id, lat, lng, photo_url, category, moderation_status)
select city_id, lat + 0.00018, lng, photo_url, 'garbage_pile', 'approved' from reports where id = '44444444-4444-4444-4444-444444444444';
select pg_temp.expect('reopen', 'nearby report reopens the original', $q$select count(*) from reports where id = '44444444-4444-4444-4444-444444444444' and status = 'open' and reopened_count = 1$q$, 1);
select pg_temp.expect('reopen', '...and keeps first_cleared_at', $q$select count(*) from reports r, first_clear f where r.id = '44444444-4444-4444-4444-444444444444' and r.first_cleared_at = f.first_cleared_at$q$, 1);
-- a later clearance never overwrites it
update reports set status = 'cleared', cleared_at = now() where id = '44444444-4444-4444-4444-444444444444';
select pg_temp.expect('reopen', 'second clearance keeps first_cleared_at', $q$select count(*) from reports r, first_clear f where r.id = '44444444-4444-4444-4444-444444444444' and r.first_cleared_at = f.first_cleared_at$q$, 1);
-- (a) a rejected clearance (every rejection path sets the report back to open) counts too
update reports set status = 'open', cleared_at = null where id = '44444444-4444-4444-4444-444444444444';
select pg_temp.expect('reopen', 'rejection counts a second reopen', $q$select reopened_count from reports where id = '44444444-4444-4444-4444-444444444444'$q$, 2);
select pg_temp.expect('reopen', 'history cannot be written over', $q$with u as (update reports set reopened_count = 0, first_cleared_at = null where id = '44444444-4444-4444-4444-444444444444' returning reopened_count) select reopened_count from u$q$, 2);
-- a report 200 m away reopens nothing
update reports set status = 'cleared', cleared_at = now() - interval '1 hour' where id = '44444444-4444-4444-4444-444444444444';
insert into reports (city_id, lat, lng, photo_url, category, moderation_status)
select city_id, lat + 0.0018, lng, photo_url, 'garbage_pile', 'approved' from reports where id = '44444444-4444-4444-4444-444444444444';
select pg_temp.expect('reopen', 'report 200 m away does not reopen', $q$select count(*) from reports where id = '44444444-4444-4444-4444-444444444444' and status = 'cleared'$q$, 1);
select pg_temp.expect('sla', 'garbage_pile due 12 h after report', $q$select count(*) from reports where id = '44444444-4444-4444-4444-444444444444' and sla_due_at = created_at + interval '12 hours'$q$, 1);

-- ════════════════════════════════════════════
-- REGISTRY (Module 3): hierarchy, plates, contractors, vehicles,
-- assignments, missed collections. Needs the registry part of seed_ops.sql.
-- ════════════════════════════════════════════
select set_config('request.jwt.claims', '', true);
create temp table reg as
select
  (select delhi_city from dash) as delhi_city,
  (select id from vehicles where registration_number = 'DL1GC1234') as v_a,       -- worker A's wards
  (select id from vehicles where registration_number = 'DL1GC5678') as v_b,       -- worker B's wards
  (select id from vehicles where registration_number = 'MH02AB4321') as v_m,      -- K/E
  (select id from contractors where name = 'Delhi Test Contractor (test)') as k_delhi,
  (select id from contractors where name = 'Mumbai K/East Test Contractor (test)') as k_mumbai,
  (select id from jurisdictions where city_id = (select mumbai_city from dash) and level = 'ulb' and code = 'BMC') as bmc,
  (select extensions.st_y(extensions.st_pointonsurface(geom)) from jurisdictions where city_id = (select delhi_city from dash) and level = 'ward' and code = '172') as lat172,
  (select extensions.st_x(extensions.st_pointonsurface(geom)) from jurisdictions where city_id = (select delhi_city from dash) and level = 'ward' and code = '172') as lng172;
grant select on reg to authenticated, anon;

-- ═══ HIERARCHY and PLATES (as postgres) ═══
select pg_temp.expect('hierarchy', 'K/E report carries its zone', $q$select count(*) from reports where id = '33333333-3333-3333-3333-333333333333' and zone_id = (select ke_zone from dash)$q$, 1);
select pg_temp.expect('hierarchy', '...and its ULB (BMC)', $q$select count(*) from reports where id = '33333333-3333-3333-3333-333333333333' and ulb_id = (select bmc from reg)$q$, 1);
select pg_temp.expect('hierarchy', 'tree: K/E zone is under BMC', $q$select count(*) from jurisdiction_tree where ancestor_id = (select bmc from reg) and descendant_id = (select ke_zone from dash) and depth = 1$q$, 1);
select pg_temp.expect('hierarchy', 'tree: every node includes itself', $q$select count(*) from jurisdictions j where not exists (select 1 from jurisdiction_tree t where t.ancestor_id = j.id and t.descendant_id = j.id and t.depth = 0)$q$, 0);
insert into vehicles (city_id, registration_number, vehicle_class) values ((select delhi_city from dash), ' dl 3c-ab 0001 ', 'other');
select pg_temp.expect('plates', 'normalised before storage', $q$select count(*) from vehicles where registration_number = 'DL3CAB0001' and plate_format_ok$q$, 1);
select pg_temp.expect_fail('plates', 'same plate twice in a city is refused', $q$insert into vehicles (city_id, registration_number, vehicle_class) values ((select delhi_city from dash), 'DL-3C-AB-0001', 'compactor')$q$);
select pg_temp.expect('plates', 'BH series accepted', $q$select plate_format_ok(normalize_plate('22 BH 1234 AA'))::int$q$, 1);
select pg_temp.expect('plates', 'bad format is a warning, not a rejection', $q$select count(*) from vehicles where registration_number = 'TESTGHOST9' and not plate_format_ok$q$, 1);

-- ═══ DELHI CITY ADMIN: the registry ═══
select pg_temp.act((select delhi from dash));
select pg_temp.expect('Delhi city admin', 'contractors: own city only', $q$select count(*) from contractors where id in ((select k_delhi from reg), (select k_mumbai from reg))$q$, 1);
select pg_temp.expect('Delhi city admin', 'vehicles: Mumbai invisible', $q$select count(*) from vehicles where id = (select v_m from reg)$q$, 0);
select pg_temp.expect_fail('Delhi city admin', 'vehicles: driver name not readable', $q$select driver_name from vehicles limit 1$q$);
select pg_temp.expect('Delhi city admin', 'import dry run: would create', $q$select (import_vehicles('[{"registration_number":"dl 9 z 9999","vehicle_class":"Compactor"}]', true) -> 'counts' ->> 'create')::int$q$, 1);
select pg_temp.expect('Delhi city admin', '...and wrote nothing', $q$select count(*) from vehicles where registration_number = 'DL9Z9999'$q$, 0);
select pg_temp.expect('Delhi city admin', 'import: bad plate format is a warning, still created', $q$select ((import_vehicles('[{"registration_number":"XYZ 1","vehicle_class":"other"}]', true) -> 'counts' ->> 'create')::int)$q$, 1);
select pg_temp.expect('Delhi city admin', 'import: missing plate rejected', $q$select ((import_vehicles('[{"registration_number":"","vehicle_class":"other"}]', true) -> 'counts' ->> 'reject')::int)$q$, 1);
select pg_temp.expect('Delhi city admin', 'import rejects an unknown class', $q$select (import_vehicles('[{"registration_number":"DL9Z9998","vehicle_class":"bus"}]', true) -> 'counts' ->> 'reject')::int$q$, 1);
select pg_temp.expect('Delhi city admin', 'import rejects a Mumbai ward code', $q$select (import_vehicles('[{"registration_number":"DL9Z9997","vehicle_class":"compactor","wards":"NOT-A-WARD"}]', true) -> 'counts' ->> 'reject')::int$q$, 1);
select pg_temp.expect('Delhi city admin', 'import for real creates it', $q$select (import_vehicles('[{"registration_number":"dl 9 z 9999","vehicle_class":"compactor","contractor":"Delhi Test Contractor (test)","wards":"172"}]', false) -> 'counts' ->> 'create')::int$q$, 1);
select pg_temp.expect('Delhi city admin', '...with its ward', $q$select count(*) from vehicle_areas va join vehicles v on v.id = va.vehicle_id where v.registration_number = 'DL9Z9999'$q$, 1);
select pg_temp.expect('Delhi city admin', 'performance: no Mumbai rows', $q$select count(*) from dashboard_vehicle_performance where city_id <> (select delhi_city from dash)$q$, 0);
select pg_temp.expect_fail('Delhi city admin', 'cannot assign the Mumbai worker', $q$insert into vehicle_assignments (vehicle_id, worker_id, assigned_date) values ((select v_a from reg), (select wid_m from ids), india_today())$q$);
-- Worker A drives B's vehicle today.
select pg_temp.expect('Delhi city admin', 'assigns worker A to B''s vehicle today', $q$with i as (insert into vehicle_assignments (vehicle_id, worker_id, assigned_date) values ((select v_b from reg), (select wid_a from ids), india_today()) returning 1) select count(*) from i$q$, 1);
select pg_temp.expect('Delhi city admin', 'copy today to tomorrow', $q$select copy_assignments(india_today(), india_today() + 1)$q$, 1);
reset role;

-- ═══ WORKER A, today on B's vehicle ═══
select pg_temp.act((select worker_a from ids));
select pg_temp.expect('worker A (assigned)', 'reports: the vehicle''s wards (B''s report)', $q$select count(*) from reports where id = (select b_report from rep)$q$, 1);
select pg_temp.expect('worker A (assigned)', 'reports: no longer his standing wards', $q$select count(*) from reports where id = (select a_report from rep)$q$, 0);
select pg_temp.expect('worker A (assigned)', 'my_vehicle_today: one vehicle', $q$select json_array_length(my_vehicle_today())$q$, 1);
select pg_temp.expect('worker A (assigned)', 'assignments: only his own', $q$select count(*) from vehicle_assignments where worker_id <> (select wid_a from ids)$q$, 0);
select pg_temp.expect_fail('worker A (assigned)', 'cannot assign himself', $q$insert into vehicle_assignments (vehicle_id, worker_id, assigned_date) values ((select v_a from reg), (select wid_a from ids), india_today() + 2)$q$);
select pg_temp.expect('worker A (assigned)', 'vehicles table: nothing', $q$select count(*) from vehicles$q$, 0);
reset role;
delete from vehicle_assignments where worker_id = (select wid_a from ids) and assigned_date = india_today();
select pg_temp.act((select worker_a from ids));
select pg_temp.expect('worker A (no assignment)', 'falls back to his standing wards', $q$select count(*) from reports where id = (select a_report from rep)$q$, 1);
reset role;

-- ═══ MUMBAI ZONE ADMIN: assignments only ═══
select pg_temp.act((select mumbai_ke from dash));
select pg_temp.expect('Mumbai zone admin', 'contractors: none (registry is city-level)', $q$select count(*) from contractors$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'contractor performance: none', $q$select count(*) from dashboard_contractor_performance$q$, 0);
select pg_temp.expect('Mumbai zone admin', 'vehicles: the one serving K/E', $q$select count(*) from vehicles where id = (select v_m from reg)$q$, 1);
select pg_temp.expect('Mumbai zone admin', 'vehicles: nothing in Delhi', $q$select count(*) from vehicles where city_id = (select delhi_city from dash)$q$, 0);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot import vehicles', $q$select import_vehicles('[]', true)$q$);
select pg_temp.expect_fail('Mumbai zone admin', 'cannot register a vehicle', $q$insert into vehicles (city_id, registration_number, vehicle_class) values ((select mumbai_city from dash), 'MH01ZZ0001', 'other')$q$);
select pg_temp.expect('Mumbai zone admin', 'can assign worker M in his zone', $q$with i as (insert into vehicle_assignments (vehicle_id, worker_id, assigned_date) values ((select v_m from reg), (select wid_m from ids), india_today()) returning 1) select count(*) from i$q$, 1);
reset role;

-- ═══ PUBLIC: "the van didn't come" ═══
set local role anon;
select pg_temp.expect('public', 'missed collection recorded', $q$select (report_missed_collection((select delhi_city from reg), (select lat172 from reg), (select lng172 from reg), india_today(), 'test-device-0001') ->> 'status' = 'recorded')::int$q$, 1);
select pg_temp.expect('public', 'same device, ward, day: already reported', $q$select (report_missed_collection((select delhi_city from reg), (select lat172 from reg), (select lng172 from reg), india_today(), 'test-device-0001') ->> 'status' = 'already_reported')::int$q$, 1);
select pg_temp.expect('public', 'yesterday is allowed', $q$select (report_missed_collection((select delhi_city from reg), (select lat172 from reg), (select lng172 from reg), india_today() - 1, 'test-device-0001') ->> 'status' = 'recorded')::int$q$, 1);
select pg_temp.expect_fail('public', 'three days ago is refused', $q$select report_missed_collection((select delhi_city from reg), (select lat172 from reg), (select lng172 from reg), india_today() - 3, 'test-device-0001')$q$);
select pg_temp.expect_fail('public', 'outside the wards is refused', $q$select report_missed_collection((select delhi_city from reg), 0, 0, india_today(), 'test-device-0001')$q$);
select pg_temp.expect_fail('public', 'cannot read missed collections', $q$select count(*) from missed_collections$q$);
select pg_temp.expect_fail('public', 'cannot read vehicles', $q$select count(*) from vehicles$q$);
reset role;

-- ═══ PERFORMANCE (as postgres) ═══
select set_config('request.jwt.claims', '', true);
select refresh_registry_performance();
select pg_temp.expect('performance', 'missed reports roll up to the contractor', $q$select (missed_collection_reports >= 2)::int from contractor_performance where contractor_id = (select k_delhi from reg)$q$, 1);
select pg_temp.expect('performance', 'an idle registered vehicle is a ghost', $q$select count(*) from vehicle_performance where registration_number = 'DL3CAB0001' and is_ghost$q$, 1);
select pg_temp.expect('performance', 'no view aggregates by worker', $q$select count(*) from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relname in ('vehicle_performance', 'contractor_performance') and a.attname like '%worker%'$q$, 0);

\set QUIET off
select n, who, check_name, case when ok then 'PASS' else 'FAIL' end as result, detail from t order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t;
rollback;
