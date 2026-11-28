alter table reports enable row level security;

create policy "anon can insert reports"
on reports for insert
to anon
with check (true);

create policy "anon can read approved reports"
on reports for select
to anon
using (moderation_status = 'approved');
