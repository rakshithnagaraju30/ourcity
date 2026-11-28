-- Public, aggregate-only dashboard data. This deliberately exposes no worker,
-- vehicle, reporter, report-location, photo, or individual report data.
create or replace function public_dashboard_summary()
returns table (
  city_id int,
  city_name text,
  open_reports bigint,
  cleared_reports bigint,
  reported_last_30_days bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    c.name,
    count(r.id) filter (where r.status <> 'cleared') as open_reports,
    count(r.id) filter (where r.status = 'cleared') as cleared_reports,
    count(r.id) filter (where r.created_at >= now() - interval '30 days') as reported_last_30_days
  from cities c
  left join reports r on r.city_id = c.id and r.moderation_status = 'approved'
  where c.is_active
  group by c.id, c.name
  order by c.name;
$$;

revoke all on function public_dashboard_summary() from public;
grant execute on function public_dashboard_summary() to anon, authenticated;
