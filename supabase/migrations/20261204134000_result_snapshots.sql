create table public.result_snapshots (
  race_id uuid not null references public.races (id),
  seq integer not null check (seq > 0),
  frozen_by uuid not null,
  frozen_at_ms bigint not null
    default floor(extract(epoch from clock_timestamp()) * 1000)::bigint
    check (frozen_at_ms >= 0),
  engine_version text not null check (btrim(engine_version) <> ''),
  gun_time_version integer not null,
  crossings_watermark jsonb not null check (jsonb_typeof(crossings_watermark) = 'object'),
  rulings_watermark jsonb not null check (jsonb_typeof(rulings_watermark) = 'object'),
  confirmation_id uuid references public.race_confirmations (id),
  created_after_official_load boolean not null,
  device_evidence jsonb not null check (jsonb_typeof(device_evidence) = 'array'),
  scoring_roster jsonb not null check (jsonb_typeof(scoring_roster) = 'array'),
  primary key (race_id, seq),
  foreign key (race_id, gun_time_version) references public.race_starts (race_id, version)
);

create function timing_private.capture_snapshot_roster()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.confirmation_id is not null and not exists (
    select from public.race_confirmations as confirmation
    where confirmation.id = new.confirmation_id and confirmation.race_id = new.race_id
  ) then
    raise exception 'The confirmation must belong to the snapshot wave' using errcode = '23514';
  end if;

  -- The freeze transaction must read the scoring inputs and insert the snapshot from the same
  -- database view. Copy values so replay never has to look up an entry in the live roster.
  select coalesce(jsonb_agg(to_jsonb(roster_entry) order by roster_entry.bib), '[]'::jsonb)
  into new.scoring_roster
  from (
    select entry.id as entry_id, entry.rider_id, entry.category_id, entry.bib
    from public.entries as entry
    where entry.race_id = new.race_id
  ) as roster_entry;

  return new;
end;
$$;

create function timing_private.reject_snapshot_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Result snapshots are append-only' using errcode = '55000';
end;
$$;

create trigger result_snapshots_capture_roster
before insert on public.result_snapshots
for each row execute function timing_private.capture_snapshot_roster();

create trigger result_snapshots_append_only
before update or delete or truncate on public.result_snapshots
for each statement execute function timing_private.reject_snapshot_mutation();

alter table public.result_snapshots enable row level security;
revoke all on public.result_snapshots from public, anon, authenticated, service_role;
revoke all on function timing_private.capture_snapshot_roster(), timing_private.reject_snapshot_mutation()
  from public, anon, authenticated, service_role;
