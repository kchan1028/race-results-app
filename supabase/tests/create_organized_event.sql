begin;

do $$
declare
  club uuid;
  other_club uuid;
  promoter uuid := gen_random_uuid();
  created uuid := gen_random_uuid();
  invalid uuid := gen_random_uuid();
  fields jsonb := '[{"name":"Morning","start":"09:00","laps":12,"categories":["Junior","Masters"]},
    {"name":"Afternoon","start":"13:30","distance":24000,"categories":["Open"]}]';
begin
  insert into auth.users (id) values (promoter);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.organizations (name) values ('Other fixture club') returning id into other_club;
  insert into public.organization_organizers values (club, promoter);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', promoter)::text, true);
  if (select array_agg(id) from public.list_my_event_setup_organizations()) is distinct from array[club] then
    raise exception 'An assigned promoter can only see their own club';
  end if;
  begin
    perform public.create_organized_event(other_club, created, 'Fixture', '2030-04-07', 'Park', 'America/Los_Angeles', 'criterium', fields);
    raise exception 'A promoter created an event for another club';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_organized_event(club, invalid, 'Fixture', '2030-04-07', 'Park', 'UTC', 'road',
      jsonb_set(fields, '{1,categories}', '["junior"]'));
    raise exception 'The same category was accepted in two waves';
  exception when invalid_parameter_value then null;
  end;
  for attempt in 1..2 loop
    if public.create_organized_event(club, created, 'Fixture', '2030-04-07', 'Park', 'America/Los_Angeles', 'criterium', fields)
      is distinct from created then
      raise exception 'The event request was not acknowledged';
    end if;
  end loop;
  if (select array_agg(event_id) from public.list_my_import_events()) is distinct from array[created] then
    raise exception 'The created event did not become available for rider import';
  end if;

  reset role;
  if exists (select from public.events where id = invalid)
    or (select count(*) from public.races where event_id = created) <> 2
    or (select count(*) from public.categories c join public.races r on r.id = c.race_id where r.event_id = created) <> 3
    or (select scheduled_start_ms from public.races where event_id = created and name = 'Morning')
       <> (extract(epoch from timestamptz '2030-04-07 16:00:00+00') * 1000)::bigint then
    raise exception 'Event creation was partial, duplicated, or used the wrong timezone';
  end if;
end;
$$;

rollback;
