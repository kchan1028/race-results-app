create function public.timing_server_epoch_ms()
returns bigint
language sql
stable
set search_path = ''
as $$
  select floor(extract(epoch from statement_timestamp()) * 1000)::bigint;
$$;

revoke all on function public.timing_server_epoch_ms()
  from public, anon, authenticated, service_role;
grant execute on function public.timing_server_epoch_ms() to authenticated;
