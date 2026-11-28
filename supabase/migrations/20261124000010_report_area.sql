-- The ward / constituencies a report fell in, with their current officials.
-- Used by the success screen right after a report is submitted.
-- security definer because the report is still pending (anon cannot read it)
-- and so anon needs no direct access to report_jurisdictions.
-- Returns one row per (jurisdiction, official); official_* is null when no
-- official is on record. Returns no rows when no jurisdiction matched.
create or replace function report_area(p_report_id uuid)
returns table (
  jurisdiction_level text,
  jurisdiction_name  text,
  official_role      text,
  official_name      text,
  official_party     text
)
language sql
stable
security definer
set search_path = public
as $$
  select j.level, j.name, r.role, r.name, r.party
  from report_jurisdictions rj
  join jurisdictions j on j.id = rj.jurisdiction_id
  left join representatives r
    on r.jurisdiction_id = j.id
   and (r.term_start is null or r.term_start <= current_date)
   and (r.term_end   is null or r.term_end   >= current_date)
  where rj.report_id = p_report_id
    and j.level in ('ward', 'assembly', 'parliament', 'ulb')
  order by array_position(array['ward', 'assembly', 'parliament', 'ulb'], j.level), r.name;
$$;

grant execute on function report_area(uuid) to anon;
