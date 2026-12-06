create function public.confirm_wave_lap_exceptions(
  wave_id uuid,
  write_id uuid,
  observed_by text,
  reviewed_rulings jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  wave_discipline text;
  observer text := btrim(observed_by);
  saved public.race_confirmations%rowtype;
begin
  select event.discipline into wave_discipline
  from public.races as wave
  join public.events as event on event.id = wave.event_id
  join public.event_staff_assignments as assignment on assignment.event_id = event.id
  where wave.id = wave_id and assignment.user_id = actor_id and assignment.role = 'official';
  if not found then
    raise exception 'An assigned official must confirm lap exceptions' using errcode = '42501';
  end if;
  if wave_discipline <> 'criterium' or write_id is null or observer is null or observer = ''
    or jsonb_typeof(reviewed_rulings) is distinct from 'object' then
    raise exception 'Provide the criterium observer and reviewed rulings' using errcode = '22023';
  end if;

  -- Serialize with ruling edits and the scoring snapshot for this wave.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

  select * into saved from public.race_confirmations where id = write_id;
  if found then
    if saved.race_id = wave_id and saved.confirmed_by = actor_id
      and saved.observer_name = observer and saved.ruling_watermark = reviewed_rulings then
      return saved.id;
    end if;
    raise exception 'This write ID belongs to a different lap confirmation' using errcode = '23505';
  end if;
  if reviewed_rulings is distinct from timing_private.current_ruling_watermark(wave_id) then
    raise exception 'The rulings changed. Review the current lap exceptions before confirming' using errcode = 'P0014';
  end if;

  insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
  values (write_id, wave_id, observer, actor_id, reviewed_rulings);
  return write_id;
end
$$;

revoke all on function public.confirm_wave_lap_exceptions(uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.confirm_wave_lap_exceptions(uuid, uuid, text, jsonb) to authenticated;
