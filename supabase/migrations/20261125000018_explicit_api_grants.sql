-- Explicit table access for the browser (anon) role.
-- New Supabase cloud projects no longer grant table privileges to anon by
-- default (local stacks still do), so the app's access is spelled out here.
-- Row level security still decides WHICH rows anon sees or writes.

-- Cities: read-only list.
alter table cities enable row level security;
create policy "anyone can read cities"
on cities for select
to anon
using (true);
grant select on cities to anon;

-- Reports: insert new ones; read approved ones (policies from the RLS migration).
-- reports_in_view runs as the caller, so it needs this select too.
grant select, insert on reports to anon;
