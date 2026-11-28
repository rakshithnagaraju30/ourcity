-- Community verification of clearings. Anyone viewing a cleared spot sees the
-- before and after photos and answers "Is this actually clean?".
-- 2 yes -> verified. 2 no -> clearing rejected, spot reopened and flagged.
-- One vote per device per clearing (same device ID as the report cap).
set search_path = public, extensions;

create table clear_votes (
  route_item_id bigint not null references route_items (id),
  fingerprint text not null check (char_length(fingerprint) between 8 and 64),
  is_clean boolean not null,
  created_at timestamptz not null default now(),
  primary key (route_item_id, fingerprint)
);
alter table clear_votes enable row level security;

-- The clearing awaiting votes on this spot, or null.
create or replace function spot_verification(p_spot_id uuid)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'item_id', ri.id,
    'completed_at', ri.completed_at,
    'after_url', ri.proof_photo_url,
    'before_url', (
      select r.photo_url from reports r
      where r.spot_id = ri.spot_id and r.created_at <= ri.completed_at
      order by r.created_at desc limit 1)
  )
  from route_items ri
  where ri.spot_id = p_spot_id and ri.state = 'done' and ri.verification = 'pending'
  order by ri.completed_at desc
  limit 1;
$$;

-- Records one vote and returns the clearing's verification state.
create or replace function vote_clean(p_item_id bigint, p_fingerprint text, p_clean boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  item route_items;
  v_yes int;
  v_no int;
begin
  select * into item from route_items where id = p_item_id for update;
  if not found or item.state <> 'done' then
    raise exception 'clearing_not_found' using errcode = 'PT404';
  end if;
  if item.verification <> 'pending' then
    return item.verification;
  end if;

  insert into clear_votes (route_item_id, fingerprint, is_clean)
  values (p_item_id, p_fingerprint, p_clean)
  on conflict do nothing;

  select count(*) filter (where is_clean), count(*) filter (where not is_clean)
  into v_yes, v_no
  from clear_votes where route_item_id = p_item_id;

  if v_yes >= 2 then
    update route_items set verification = 'verified' where id = p_item_id;
    return 'verified';
  end if;

  if v_no >= 2 then
    update route_items set verification = 'rejected' where id = p_item_id;
    -- Its reports are open again.
    update reports set status = 'open', cleared_at = null, cleared_item_id = null
    where cleared_item_id = p_item_id;
    -- The spot is dirty, and the clearing no longer counts.
    update spots set
      state = 'active',
      needs_review = true,
      times_cleared = greatest(times_cleared - 1, 0),
      last_cleared_at = (
        select max(completed_at) from route_items
        where spot_id = item.spot_id and state = 'done' and id <> p_item_id
          and verification is distinct from 'rejected')
    where id = item.spot_id;
    return 'rejected';
  end if;

  return 'pending';
end $$;

grant execute on function spot_verification(uuid) to anon;
grant execute on function vote_clean(bigint, text, boolean) to anon;

reset search_path;
