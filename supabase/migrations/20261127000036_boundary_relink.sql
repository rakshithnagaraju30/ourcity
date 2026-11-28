-- Boundary imports must pick the same single ward as the insert trigger,
-- including where two ward polygons share an edge.
create or replace function public.relink_city_jurisdictions(p_city_id int)
returns int language plpgsql security definer set search_path = public,extensions as $$
declare added int;
begin
  perform refresh_report_hierarchy(p_city_id);
  delete from report_jurisdictions rj using reports r,jurisdictions j
  where rj.report_id=r.id and rj.jurisdiction_id=j.id and r.city_id=p_city_id
    and ((j.level='ward' and j.id is distinct from r.ward_id)
      or (j.city_id is not null and j.city_id<>r.city_id)
      or not ST_Covers(j.geom,r.geom));
  insert into report_jurisdictions(report_id,jurisdiction_id)
    select r.id,j.id from reports r cross join lateral jurisdictions_at(r.lat,r.lng) j
    where r.city_id=p_city_id and (j.id=r.ward_id or
      (j.level<>'ward' and (j.city_id is null or j.city_id=p_city_id)))
    on conflict do nothing;
  get diagnostics added = row_count;
  update spots s set jurisdiction_id=h.ward_id from
    (select s1.id,w.ward_id from spots s1
     cross join lateral hierarchy_for_point(s1.city_id,s1.lat,s1.lng) w where s1.city_id=p_city_id) h
    where s.id=h.id and s.jurisdiction_id is distinct from h.ward_id;
  return added;
end $$;
