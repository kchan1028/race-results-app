-- Preserve every existing event as private. New events choose Public but start as drafts.
alter table public.events
  add column public_visibility boolean not null default false,
  add column published boolean not null default false;
alter table public.events alter column public_visibility set default true;

alter table public.races
  add column published_snapshot_seq integer,
  add foreign key (id, published_snapshot_seq) references public.result_snapshots (race_id, seq);

alter table public.riders add column hide_from_public_results boolean not null default false;

create function public.list_my_event_publication()
returns table (event_id uuid, event_name text, event_date date, public_visibility boolean, published boolean, waves jsonb)
language sql stable security definer
set search_path = ''
as $$
  select event.id, event.name, event.event_date, event.public_visibility, event.published,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', wave.id, 'name', wave.name, 'published_snapshot_seq', wave.published_snapshot_seq,
        'latest_snapshot_seq', (select max(snapshot.seq) from public.result_snapshots as snapshot
          where snapshot.race_id = wave.id)
      ) order by wave.scheduled_start_ms, wave.id)
      from public.races as wave where wave.event_id = event.id
    ), '[]'::jsonb)
  from public.events as event
  join public.organization_organizers as membership on membership.organization_id = event.organization_id
  where membership.user_id = (select auth.uid())
  order by event.event_date desc, event.id;
$$;

create function public.set_event_publication(target_event uuid, show_publicly boolean, publish_page boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.events as event set public_visibility = show_publicly, published = publish_page
  where event.id = target_event and exists (
    select from public.organization_organizers as membership
    where membership.organization_id = event.organization_id and membership.user_id = (select auth.uid())
  );
  if not found then
    raise exception 'An event owner or club admin must manage visibility.' using errcode = '42501';
  end if;
end;
$$;

create function public.set_wave_publication(target_wave uuid, release_snapshot integer)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  -- The composite foreign key rejects a snapshot that does not belong to this wave.
  update public.races as wave set published_snapshot_seq = release_snapshot
  where wave.id = target_wave and exists (
    select from public.events as event
    join public.organization_organizers as membership on membership.organization_id = event.organization_id
    where event.id = wave.event_id and membership.user_id = (select auth.uid())
  );
  if not found then
    raise exception 'An event owner or club admin must manage results publication.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.list_my_event_publication(),
  public.set_event_publication(uuid, boolean, boolean), public.set_wave_publication(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_event_publication(),
  public.set_event_publication(uuid, boolean, boolean), public.set_wave_publication(uuid, integer)
  to authenticated;
