-- Persist cleanup attempts so a permanently unavailable document cannot keep
-- later collected orders outside the bounded cleanup batch forever.
alter table public.orders add column if not exists purge_attempted_at timestamptz;
create index if not exists orders_pending_purge_idx
  on public.orders(purge_attempted_at asc nulls first,created_at,id)
  where order_status = 'collected';

create or replace function public.velox_schema_version() returns integer
language sql security invoker set search_path = '' as $$ select 3; $$;
revoke all on function public.velox_schema_version() from public,anon,authenticated;
grant execute on function public.velox_schema_version() to service_role;
