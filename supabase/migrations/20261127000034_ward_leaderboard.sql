alter table public.reports drop constraint reports_severity_check,
  add constraint reports_severity_check check (severity between 1 and 4);

create or replace trigger reports_push_severe after insert on public.reports
for each row when (new.severity >= 3) execute function public.reports_push_severe();

-- Publish ward totals only. The individual missed-collection records remain private.
create function public.ward_missed_counts(p_city_id int)
returns table (code text, missed_count bigint)
language sql stable security definer set search_path = public
as $$
  select j.code, count(*)
  from missed_collections m
  join jurisdictions j on j.id = m.ward_id and j.city_id = m.city_id
  join cities c on c.id = m.city_id and c.is_active
  where m.city_id = p_city_id and m.for_date between india_today() - 29 and india_today()
  group by j.code;
$$;
revoke all on function public.ward_missed_counts(int) from public;
grant execute on function public.ward_missed_counts(int) to anon, authenticated;
