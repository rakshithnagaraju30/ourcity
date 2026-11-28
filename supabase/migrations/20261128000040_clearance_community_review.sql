set search_path = public;

alter table clearances add column community_verified_at timestamptz;

create table clearance_votes (
  clearance_id uuid not null references clearances(id),
  fingerprint text not null check (char_length(fingerprint) between 8 and 64),
  is_clean boolean not null,
  reason text check (reason in ('different_location','still_present','partial','unclear','other')),
  explanation text check (char_length(explanation) <= 240),
  created_at timestamptz not null default now(),
  primary key (clearance_id,fingerprint),
  check (is_clean = (reason is null) and (not is_clean or explanation is null))
);
alter table clearance_votes enable row level security;
revoke all on clearance_votes from public, anon, authenticated;

-- Keep one rejection path for office and community decisions.
create function reopen_clearance(p_id uuid, p_reviewer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_spot uuid;
begin
  select r.spot_id into v_spot from clearances c join reports r on r.id = c.report_id where c.id = p_id;
  if v_spot is not null then
    perform 1 from spots where id = v_spot for update;
  end if;
  update clearances set review_status = 'rejected', reviewed_by = p_reviewer, reviewed_at = now()
    where id = p_id;
  update reports set status = 'open', cleared_at = null, cleared_by_worker_id = null,
    after_photo_url = null, cleared_clearance_id = null
    where cleared_clearance_id = p_id;
  if v_spot is not null then
    update spots set
      state = case when state = 'fixed_permanently' then state
        when exists (select from reports r where r.spot_id = v_spot and r.status <> 'cleared') then 'active'
        else state end,
      needs_review = true,
      times_cleared = greatest(times_cleared - 1,0),
      last_cleared_at = greatest(
        (select max(c.captured_at) from clearances c join reports r on r.id = c.report_id
          where r.spot_id = v_spot and c.review_status <> 'rejected'),
        (select max(ri.completed_at) from route_items ri where ri.spot_id = v_spot
          and ri.state = 'done' and ri.verification is distinct from 'rejected'))
    where id = v_spot;
  end if;
end $$;

create or replace function review_clearance(p_clearance_id uuid,p_approve boolean)
returns text language plpgsql security definer set search_path = public as $$
declare c clearances;
begin
  select * into c from clearances where id = p_clearance_id for update;
  if not found or not worker_in_office(c.worker_id,my_admin_office_id()) then
    raise exception 'clearance_not_found' using errcode = 'PT404';
  end if;
  if c.review_status <> 'pending' then return c.review_status; end if;
  if p_approve then
    update clearances set review_status = 'approved', reviewed_by = auth.uid(), reviewed_at = now() where id = c.id;
    return 'approved';
  end if;
  perform reopen_clearance(c.id,auth.uid());
  return 'rejected';
end $$;

create function public_clearance_review(p_report_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when current.id is not null then jsonb_build_object('id',current.id,
      'status',case when current.community_verified_at is not null or current.review_status = 'approved'
        then 'verified' else 'pending' end)
    when r.status <> 'cleared' and latest.review_status = 'rejected' and not exists (
      select from route_items later where later.spot_id = r.spot_id and later.state = 'done'
        and later.verification is distinct from 'rejected' and later.completed_at > latest.created_at
    ) then jsonb_build_object('status','rejected')
    when r.status = 'cleared' and ri.id is not null then jsonb_build_object('route_item_id',ri.id,'status',ri.verification)
    end
  from reports r
  left join clearances current on current.id = r.cleared_clearance_id
  left join route_items ri on ri.id = r.cleared_item_id
  left join lateral (
    select c.review_status,c.created_at from clearances c join reports original on original.id = c.report_id
    where c.created_at >= r.created_at
      and (original.id = r.id or original.spot_id = r.spot_id)
    order by c.created_at desc, c.id desc limit 1
  ) latest on r.status <> 'cleared'
  where r.id = p_report_id and r.moderation_status = 'approved';
$$;

create function vote_clearance(p_id uuid,p_fingerprint text,p_clean boolean,
  p_reason text default null,p_explanation text default null)
returns text language plpgsql security definer set search_path = public as $$
declare c clearances; v_yes int; v_no int;
begin
  select * into c from clearances where id = p_id for update;
  if not found or not exists (select from reports r
    where r.cleared_clearance_id = p_id and r.moderation_status = 'approved' and r.status = 'cleared') then
    raise exception 'clearance_not_found' using errcode = 'PT404';
  end if;
  if c.review_status = 'approved' or c.community_verified_at is not null then return 'verified'; end if;
  insert into clearance_votes(clearance_id,fingerprint,is_clean,reason,explanation)
    values (p_id,p_fingerprint,p_clean,p_reason,nullif(trim(p_explanation),''))
    on conflict do nothing;
  select count(*) filter (where is_clean),count(*) filter (where not is_clean)
    into v_yes,v_no from clearance_votes where clearance_id = p_id;
  if v_no >= 2 then
    perform reopen_clearance(p_id,null);
    return 'rejected';
  elsif v_yes >= 2 then
    update clearances set community_verified_at = now() where id = p_id;
    return 'verified';
  end if;
  return 'pending';
end $$;

create function office_clearance_complaints(p_ids uuid[])
returns table (clearance_id uuid,reason text,explanation text)
language sql stable security definer set search_path = public as $$
  select v.clearance_id,v.reason,v.explanation
  from clearance_votes v join clearances c on c.id = v.clearance_id
  where not v.is_clean and v.clearance_id = any(p_ids)
    and worker_in_office(c.worker_id,my_admin_office_id());
$$;

revoke all on function reopen_clearance(uuid,uuid), public_clearance_review(uuid),
  vote_clearance(uuid,text,boolean,text,text), office_clearance_complaints(uuid[]) from public, anon, authenticated;
grant execute on function public_clearance_review(uuid), vote_clearance(uuid,text,boolean,text,text) to anon, authenticated;
grant execute on function office_clearance_complaints(uuid[]) to authenticated;

reset search_path;
