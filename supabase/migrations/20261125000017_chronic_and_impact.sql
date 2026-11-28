-- Chronic spots (the prevention path) and the city impact numbers.
set search_path = public, extensions;

-- ------------------------------------------------------------
-- Admin only (SQL editor; there is no admin UI):
--   select mark_spot_fixed('<spot id>', 'Bin installed by ward office');
-- The spot leaves the route sheets. If it is reported again it flips back
-- to active automatically (see spot_add_report).
-- ------------------------------------------------------------
create or replace function mark_spot_fixed(p_spot_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update spots set state = 'fixed_permanently', fixed_at = now(), fixed_note = p_note
  where id = p_spot_id;
  if not found then raise exception 'spot not found'; end if;
  -- Pending work for it is no longer needed.
  delete from route_items where spot_id = p_spot_id and state = 'pending' and due_date >= india_today();
end $$;

revoke execute on function mark_spot_fixed(uuid, text) from public, anon, authenticated;

-- Chronic spots in a city, most-reported first. Grouping by cause happens on the page.
create or replace function chronic_spots(p_city_slug text)
returns table (
  spot_id uuid,
  cause text,
  landmark text,
  ward text,
  times_reported int,
  avg_days_to_recur real,
  councillor text
)
language sql
stable
security definer
set search_path = public
as $$
  select s.id,
         s.cause,
         coalesce(s.landmark, (
           select r.landmark from reports r
           where r.spot_id = s.id and r.landmark is not null
           order by r.created_at desc limit 1)),
         j.name,
         s.times_reported,
         s.avg_days_to_recur,
         (select rep.name from representatives rep
          where rep.jurisdiction_id = s.jurisdiction_id and rep.role = 'councillor'
            and (rep.term_start is null or rep.term_start <= current_date)
            and (rep.term_end is null or rep.term_end >= current_date)
          order by rep.term_start desc nulls last limit 1)
  from spots s
  join cities c on c.id = s.city_id
  left join jurisdictions j on j.id = s.jurisdiction_id
  where c.slug = p_city_slug
    and s.is_chronic
    and s.state <> 'fixed_permanently'
  order by s.times_reported desc, s.last_reported_at desc;
$$;

-- ------------------------------------------------------------
-- The five impact numbers. Null means not enough data yet.
-- A clearing = a route item marked done whose community check did not reject it.
-- ------------------------------------------------------------
create or replace function city_impact(p_city_slug text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  with city as (
    select id from cities where slug = p_city_slug
  ),
  clearings as (
    select ri.id, ri.spot_id, ri.completed_at, ri.was_predicted
    from route_items ri
    join spots s on s.id = ri.spot_id
    where s.city_id = (select id from city)
      and ri.state = 'done'
      and ri.verification is distinct from 'rejected'
  ),
  clearing_outcome as (
    select c.*,
           exists (
             select 1 from reports r
             where r.spot_id = c.spot_id
               and r.created_at > c.completed_at
               and r.created_at <= c.completed_at + interval '30 days'
           ) as came_back
    from clearings c
  ),
  fixed as (
    select s.fixed_at, s.avg_days_to_recur
    from spots s
    where s.city_id = (select id from city) and s.state = 'fixed_permanently'
  )
  select json_build_object(
    -- 1. Median hours from report to cleared.
    'median_hours_to_clear', (
      select percentile_cont(0.5) within group (order by extract(epoch from (r.cleared_at - r.created_at)) / 3600)
      from reports r
      where r.city_id = (select id from city) and r.cleared_at is not null
    ),
    -- 2. % of clearings reported again within 30 days. Only clearings whose
    --    30 days are over, or that already came back, can be judged.
    'recurrence_rate_pct', (
      select round(100.0 * count(*) filter (where came_back) / nullif(count(*), 0), 1)
      from clearing_outcome
      where came_back or completed_at <= now() - interval '30 days'
    ),
    'recurrence_sample', (
      select count(*) from clearing_outcome
      where came_back or completed_at <= now() - interval '30 days'
    ),
    -- 3. Average days between recurrences, weighted by how often each spot recurred.
    'avg_days_between_recurrences', (
      select round((sum(s.avg_days_to_recur * s.times_recurred) / nullif(sum(s.times_recurred), 0))::numeric, 1)
      from spots s
      where s.city_id = (select id from city) and s.times_recurred > 0
    ),
    -- 4. Spots fixed permanently, and the repeat cleanings that avoided:
    --    days since the fix divided by how often it used to come back.
    'fixed_permanently', (select count(*) from fixed),
    'cleanings_avoided', (
      select coalesce(sum(floor(extract(epoch from (now() - fixed_at)) / 86400 / avg_days_to_recur)), 0)
      from fixed
      where fixed_at is not null and avg_days_to_recur > 0
    ),
    -- 5. Clearings done before anyone reported the spot: the predictive catches.
    'predictive_catches', (select count(*) from clearings where was_predicted)
  );
$$;

grant execute on function chronic_spots(text) to anon;
grant execute on function city_impact(text) to anon;

reset search_path;
