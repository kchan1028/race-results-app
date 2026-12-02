create schema timing_private;
revoke all on schema timing_private from public, anon, authenticated, service_role;

create function timing_private.is_bound_timing_operator(
  write_race_id uuid,
  write_device_id uuid,
  write_operator_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select from public.race_device_timers as binding
    where binding.race_id = write_race_id
      and binding.device_id = write_device_id
      and binding.timer_id = write_operator_id
      and binding.timer_id = (select auth.uid())
  );
$$;

revoke all on function timing_private.is_bound_timing_operator(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
