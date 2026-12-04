begin;

do $$
begin
  if exists (
    select from (values ('anon'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'public.timing_server_epoch_ms()', 'execute')
  ) then
    raise exception 'Only signed-in users may request the timing clock';
  end if;
end
$$;

set local role authenticated;

do $$
declare
  minimum_ms bigint := floor(extract(epoch from statement_timestamp()) * 1000)::bigint;
  returned_ms bigint := public.timing_server_epoch_ms();
begin
  if returned_ms is distinct from minimum_ms then
    raise exception 'Expected the database statement timestamp in epoch milliseconds';
  end if;
end
$$;

rollback;
