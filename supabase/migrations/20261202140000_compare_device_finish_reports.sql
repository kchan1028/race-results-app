create function public.compare_device_finish_report(report_client_id uuid)
returns table (reported_count integer, stored_count bigint, counts_match boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  select report.crossing_count, totals.stored_count, report.crossing_count = totals.stored_count
  from public.device_wave_events as report
  cross join lateral (
    select count(*) as stored_count
    from public.crossings as crossing
    where crossing.race_id = report.race_id
      and crossing.device_id = report.device_id
      and crossing.device_seq <= report.last_seq
  ) as totals
  where report.client_id = report_client_id
    and report.kind = 'end'
    and report.source = 'device';
$$;

revoke all on function public.compare_device_finish_report(uuid)
  from public, anon, authenticated, service_role;
