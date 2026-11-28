-- Approved reports inside the current map bounds, capped at 1000 rows.
-- Runs as the caller, so the reports RLS policies still apply.
create or replace function reports_in_view(
  min_lat double precision, min_lng double precision,
  max_lat double precision, max_lng double precision)
returns setof reports
language sql stable as $$
  select * from reports
  where moderation_status = 'approved'
    and lat between min_lat and max_lat
    and lng between min_lng and max_lng
  limit 1000;
$$;
