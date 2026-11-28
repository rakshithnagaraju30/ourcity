-- Admin tooling (scripts/ops_accounts.mjs, worker-access) runs as service_role.
-- New cloud projects grant it nothing by default.
grant select, insert, update on public.office_admins to service_role;
grant select, insert, update on public.workers, public.worker_areas to service_role;
grant select on public.offices, public.jurisdictions, public.cities to service_role;
