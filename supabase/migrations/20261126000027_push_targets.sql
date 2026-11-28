-- Who gets which push. Called only by the push-dispatch edge function
-- (service role); never by the apps.

-- Open spots per active worker, for the morning digest.
create or replace function public.push_digest_targets()
returns table (worker_id uuid, open_count int)
language sql
stable
security definer
set search_path = public
as $$
  select w.id, count(distinct coalesce(r.spot_id, r.id))::int
  from workers w
  join offices o on o.id = w.office_id and o.is_active
  join reports r on r.status <> 'cleared' and r.moderation_status = 'approved'
  left join report_assignments ra on ra.report_id = r.id
  where w.is_active
    and (ra.worker_id = w.id
         or (ra.report_id is null and exists (
               select 1 from report_jurisdictions rj
               join worker_areas wa on wa.jurisdiction_id = rj.jurisdiction_id and wa.worker_id = w.id
               where rj.report_id = r.id)))
  group by w.id;
$$;

-- Active workers responsible for one report.
create or replace function public.push_severe_targets(p_report_id uuid)
returns table (worker_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct w.id
  from workers w
  join offices o on o.id = w.office_id and o.is_active
  where w.is_active
    and (
      exists (select 1 from report_assignments ra where ra.report_id = p_report_id and ra.worker_id = w.id)
      or (not exists (select 1 from report_assignments ra where ra.report_id = p_report_id)
          and exists (select 1 from report_jurisdictions rj
                      join worker_areas wa on wa.jurisdiction_id = rj.jurisdiction_id and wa.worker_id = w.id
                      where rj.report_id = p_report_id))
    );
$$;

revoke execute on function public.push_digest_targets(), public.push_severe_targets(uuid)
  from public, anon, authenticated;
grant execute on function public.push_digest_targets(), public.push_severe_targets(uuid) to service_role;

-- The edge functions run as service_role. New cloud projects do not grant it
-- table access by default, so spell out what they use.
grant select, insert on public.push_log to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select, update (auth_user_id) on public.workers to service_role;
grant select on public.reports, public.office_admins, public.offices to service_role;
