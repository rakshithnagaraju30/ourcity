-- After a report is inserted, link it to every jurisdiction containing its point.
-- security definer: anon inserts reports but should not need write access
-- to report_jurisdictions itself.
create or replace function link_report_jurisdictions()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  insert into report_jurisdictions (report_id, jurisdiction_id)
  select new.id, j.id
  from jurisdictions_at(new.lat, new.lng) as j;
  return new;
end;
$$;

create trigger reports_link_jurisdictions
after insert on reports
for each row execute function link_report_jurisdictions();
