alter table public.races
  add column preselected_for_shadow boolean not null default false;

create table public.official_result_loads (
  race_id uuid not null,
  seq integer not null check (seq > 0),
  snapshot_seq integer not null,
  loaded_by uuid not null,
  request_id uuid not null default gen_random_uuid(),
  loaded_at_ms bigint not null
    default floor(extract(epoch from clock_timestamp()) * 1000)::bigint
    check (loaded_at_ms >= 0),
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0),
  primary key (race_id, seq),
  unique (race_id, request_id),
  foreign key (race_id, snapshot_seq) references public.result_snapshots (race_id, seq)
);

create function timing_private.normalize_official_rows(source_rows jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(row) order by row.bib), '[]'::jsonb)
  from jsonb_to_recordset(source_rows) as row(
    bib integer, status text, place integer, laps_down integer, elapsed_ms bigint,
    finish text, group_elapsed_ms bigint, place_changed_after_protest boolean
  );
$$;

create function timing_private.check_official_result_load()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  saved_roster jsonb;
begin
  select snapshot.scoring_roster into saved_roster
  from public.result_snapshots as snapshot
  where snapshot.race_id = new.race_id and snapshot.seq = new.snapshot_seq
    and not snapshot.created_after_official_load;
  if not found then
    raise exception 'Official results require a snapshot frozen before the first official load' using errcode = '23514';
  end if;

  if jsonb_typeof(new.rows) is distinct from 'array' then
    raise exception 'Official results must be an array of normalized rows' using errcode = '23514';
  end if;

  if exists (
    select from jsonb_to_recordset(new.rows) as row(
      bib integer, status text, place integer, laps_down integer, elapsed_ms bigint,
      finish text, group_elapsed_ms bigint, place_changed_after_protest boolean
    )
    where row.bib is null or not saved_roster @> jsonb_build_array(jsonb_build_object('bib', row.bib))
      or row.status is null or row.status not in ('OK','PULLED','OTL','DNF','DNS','DQ')
      or row.place <= 0 or row.laps_down < 0 or row.elapsed_ms < 0 or row.group_elapsed_ms < 0
      or row.finish not in ('solo', 'bunch')
  ) or exists (
    select from jsonb_to_recordset(new.rows) as row(bib integer)
    group by row.bib having count(*) > 1
  ) then
    raise exception 'Official results contain an invalid or repeated bib or result' using errcode = '23514';
  end if;

  -- Retain scoring fields only. The organizer may need to remove personal details from a source
  -- file before uploading, and the database does not preserve the original file.
  new.rows := timing_private.normalize_official_rows(new.rows);
  return new;
end;
$$;

create function timing_private.reject_official_result_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Official result loads are append-only' using errcode = '55000';
end;
$$;

create function timing_private.mark_snapshot_official_load()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_after_official_load := exists (
    select from public.official_result_loads as loaded where loaded.race_id = new.race_id
  );
  return new;
end;
$$;

create trigger result_snapshots_mark_official_load
before insert on public.result_snapshots
for each row execute function timing_private.mark_snapshot_official_load();

create trigger official_result_loads_check
before insert on public.official_result_loads
for each row execute function timing_private.check_official_result_load();

create trigger official_result_loads_append_only
before update or delete or truncate on public.official_result_loads
for each statement execute function timing_private.reject_official_result_mutation();

alter table public.official_result_loads enable row level security;
revoke all on public.official_result_loads from public, anon, authenticated, service_role;
revoke all on function timing_private.normalize_official_rows(jsonb),
  timing_private.check_official_result_load(), timing_private.reject_official_result_mutation(),
  timing_private.mark_snapshot_official_load()
  from public, anon, authenticated, service_role;
