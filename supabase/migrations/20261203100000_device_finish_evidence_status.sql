create function timing_private.device_finish_evidence_status(wave_id uuid)
returns table (device_id uuid, status text)
language sql
stable
security invoker
set search_path = ''
as $$
  select device.device_id, case
    when phone.kind = 'resume' then 'resumed'
    when phone.client_id is null and paper.client_id is null then 'missing'
    when phone.crossing_count <> paper.crossing_count then 'report_conflict'
    when phone.kind = 'end' then
      case when comparison.counts_match then 'matched' else 'count_mismatch' end
    when paper.crossing_count = (
      select count(*) from public.crossings as crossing
      where crossing.race_id = device.race_id and crossing.device_id = device.device_id
        and crossing.device_seq is not null
    ) then 'matched'
    else 'count_mismatch'
  end
  from public.race_devices as device
  left join lateral (
    select report.client_id, report.kind, report.crossing_count
    from public.device_wave_events as report
    where report.race_id = device.race_id and report.device_id = device.device_id
      and report.source = 'device'
    order by report.received_at desc, report.client_id desc
    limit 1
  ) as phone on true
  left join lateral (
    select report.client_id, report.crossing_count
    from public.device_wave_events as report
    where report.race_id = device.race_id and report.device_id = device.device_id
      and report.source = 'paper'
    order by report.received_at desc, report.client_id desc
    limit 1
  ) as paper on true
  left join lateral public.compare_device_finish_report(phone.client_id) as comparison on true
  where device.race_id = wave_id;
$$;

revoke all on function timing_private.device_finish_evidence_status(uuid)
  from public, anon, authenticated, service_role;
