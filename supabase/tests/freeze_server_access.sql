begin;

do $$
begin
  if exists (
    select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'timing_private.freeze_view(uuid,uuid)', 'execute')
      or has_function_privilege(role_name, 'timing_private.append_freeze(uuid,uuid,text)', 'execute')
      or has_function_privilege(role_name, 'timing_private.replay_frozen_wave(uuid,integer,uuid)', 'execute')
  ) then
    raise exception 'API roles can execute a privileged freeze function';
  end if;

  if has_table_privilege('race_freeze_executor', 'public.result_snapshots', 'select,insert,update,delete,truncate')
    or has_table_privilege('race_freeze_executor', 'public.entries', 'select') then
    raise exception 'The freeze role has direct access to scoring tables';
  end if;
end
$$;

set local role race_freeze_executor;

do $$
begin
  if timing_private.freeze_view(gen_random_uuid(), gen_random_uuid()) is not null
    or timing_private.replay_frozen_wave(gen_random_uuid(), 1, gen_random_uuid()) is not null then
    raise exception 'An unassigned official can read freeze inputs';
  end if;
  begin
    perform timing_private.append_freeze(gen_random_uuid(), gen_random_uuid(), 'fixture-engine');
    raise exception 'The freeze function accepted ordinary transaction isolation';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$$;

rollback;
