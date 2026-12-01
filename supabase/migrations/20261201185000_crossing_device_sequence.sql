alter table public.crossings
  add column device_seq bigint,
  add constraint crossings_device_sequence_original_only
    check (device_seq is null or (device_seq > 0 and version = 1 and source = 'manual'));

create unique index crossings_device_sequence_idx
  on public.crossings (race_id, device_id, device_seq)
  where device_seq is not null;
