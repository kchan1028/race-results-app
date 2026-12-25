const { createServer } = require('node:http');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const timer = '10000000-0000-4000-8000-000000000002';
const judge = '10000000-0000-4000-8000-000000000001';
const starter = '10000000-0000-4000-8000-000000000003';
const organizer = '10000000-0000-4000-8000-000000000004';
const authorization = { 'Bearer fixture-organizer': organizer, 'Bearer fixture-timer': timer, 'Bearer fixture-official': judge, 'Bearer fixture-starter': starter };
const connectionString = process.env.RACE_TEST_POSTGRES_URL;
assert.equal(new URL(connectionString).hostname, '127.0.0.1');
const db = new Pool({ connectionString });

async function asStaff(account, sql, parameters = []) {
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query('set local role authenticated');
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: account })]);
    const result = await client.query(sql, parameters);
    await client.query('commit');
    return result.rows;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

async function bodyOf(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}

createServer(async (req, res) => {
  const resource = new URL(req.url, 'http://127.0.0.1').pathname;
  const account = authorization[req.headers.authorization];
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:3154');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
  res.setHeader('Content-Type', 'application/json');
  const answer = (data, status = 200) => {
    res.statusCode = status;
    res.end(JSON.stringify(data));
  };
  try {
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
    if (!account || req.headers.apikey !== 'fixture-public') return answer({ message: 'Invalid credentials' }, 401);
    if (resource === '/auth/v1/user') return answer({ id: account });
    if (resource === '/rest/v1/rpc/timing_server_epoch_ms') {
      return answer(Number((await asStaff(account, 'select public.timing_server_epoch_ms() as ms'))[0].ms));
    }
    if (resource === '/rest/v1/rpc/list_my_staff_tools') {
      return answer((await asStaff(account, 'select public.list_my_staff_tools() as tools'))[0].tools);
    }
    if (resource === '/rest/v1/rpc/list_my_event_publication') {
      return answer(await asStaff(account, `select event_id, event_name, event_date::text, public_visibility, published, waves
        from public.list_my_event_publication()`));
    }
    if (resource === '/rest/v1/rpc/set_event_publication') {
      const args = await bodyOf(req);
      await asStaff(account, 'select public.set_event_publication($1,$2,$3)', [args.target_event, args.show_publicly, args.publish_page]);
      return answer(null);
    }
    if (resource === '/rest/v1/rpc/set_wave_publication') {
      const args = await bodyOf(req);
      await asStaff(account, 'select public.set_wave_publication($1,$2)', [args.target_wave, args.release_snapshot]);
      return answer(null);
    }
    if (resource === '/rest/v1/rpc/load_wave_sign_off') {
      const args = await bodyOf(req);
      return answer((await asStaff(account, 'select public.load_wave_sign_off($1) as state', [args.target_wave]))[0].state);
    }
    if (resource === '/rest/v1/rpc/sign_off_wave') {
      const args = await bodyOf(req);
      await asStaff(account, 'select public.sign_off_wave($1,$2,$3)', [args.target_wave, args.release_snapshot, args.expected_version]);
      return answer(null);
    }
    if (resource === '/rest/v1/rpc/reopen_wave') {
      const args = await bodyOf(req);
      await asStaff(account, 'select public.reopen_wave($1,$2,$3)', [args.target_wave, args.expected_version, args.reopen_reason]);
      return answer(null);
    }
    // The project owner ends the pilot in the database; no screen does it.
    if (resource === '/fixture/end-pilot') {
      await db.query('update public.events set pilot = false');
      return answer(null);
    }
    if (resource === '/rest/v1/rpc/list_my_series_setup') {
      return answer(await asStaff(account, 'select * from public.list_my_series_setup()'));
    }
    if (resource === '/rest/v1/rpc/save_series_setup') {
      const args = await bodyOf(req);
      await asStaff(account, 'select public.save_series_setup($1,$2,$3,$4,$5,$6::jsonb,$7)', [args.target_organization,
        args.target_series, args.series_name, args.place_points, args.tie_break_rules, JSON.stringify(args.member_events), args.expected_version]);
      return answer(null);
    }
    if (resource === '/rest/v1/rpc/list_my_starter_waves') {
      return answer(await asStaff(account, 'select race_id, event_name, event_date::text, wave_name, started from public.list_my_starter_waves()'));
    }
    if (resource === '/rest/v1/rpc/list_my_timing_assignments') {
      return answer((await asStaff(account, 'select * from public.list_my_timing_assignments()'))
        .map((assignment) => ({
          ...assignment,
          active_from_ms: Number(assignment.active_from_ms),
          gun_time_ms: assignment.gun_time_ms === null ? null : Number(assignment.gun_time_ms),
        })));
    }
    if (resource === '/rest/v1/crossings') {
      const row = await bodyOf(req);
      assert.equal(account, timer);
      assert.equal(new URL(req.url, 'http://127.0.0.1').searchParams.get('on_conflict'), 'client_id,race_id,device_id,operator_id');
      assert.match(req.headers.prefer, /resolution=ignore-duplicates/);
      const keys = ['client_id', 'crossing_id', 'version', 'race_id', 'bib', 'captured_at_ms', 'crossed_at_ms', 'device_id',
        'clock_offset_ms', 'source', 'state', 'operator_id', 'device_seq', 'deleted'];
      const params = keys.map((key) => row[key]);
      await asStaff(account,
        `insert into public.crossings (${keys.join(',')}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')})
         on conflict (client_id,race_id,device_id,operator_id) do nothing`, params);
      return answer(null, 201);
    }
    if (resource === '/rest/v1/rpc/load_official_wave_review') {
      const args = await bodyOf(req);
      return answer((await asStaff(account, 'select * from public.load_official_wave_review($1)', [args.wave_id]))
        .map((row) => ({ ...row, gun_time_ms: row.gun_time_ms === null ? null : Number(row.gun_time_ms) })));
    }
    if (resource === '/rest/v1/rpc/list_wave_entry_rulings') {
      const args = await bodyOf(req);
      return answer(await asStaff(account, 'select * from public.list_wave_entry_rulings($1)', [args.wave_id]));
    }
    if (resource === '/rest/v1/rpc/record_entry_ruling') {
      const args = await bodyOf(req);
      const keys = ['wave_id', 'target_entry_id', 'write_id', 'expected_version', 'ruling_kind',
        'ruling_source', 'laps_down_count', 'pulled_on_lap', 'pulled_in_order', 'free_lap_note'];
      return answer((await asStaff(account, 'select public.record_entry_ruling($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as version',
        keys.map((key) => args[key])))[0].version);
    }
    if (resource === '/rest/v1/rpc/confirm_wave_lap_exceptions') {
      const args = await bodyOf(req);
      return answer((await asStaff(account, 'select public.confirm_wave_lap_exceptions($1,$2,$3,$4) as id',
        [args.wave_id, args.write_id, args.observed_by, args.reviewed_rulings]))[0].id);
    }
    if (resource === '/rest/v1/rpc/record_race_start') {
      const args = await bodyOf(req);
      return answer((await asStaff(account, 'select public.record_race_start($1,$2,$3,$4) as version',
        [args.wave_id, args.expected_version, args.gun_time_ms, args.start_source]))[0].version);
    }
    if (resource === '/rest/v1/rpc/list_my_review_waves') {
      return answer(await asStaff(account, 'select race_id, event_name, event_date::text, wave_name from public.list_my_review_waves()'));
    }
    if (resource === '/rest/v1/rpc/correct_measured_bib') {
      const args = await bodyOf(req);
      const keys = ['wave_id', 'measured_crossing', 'expected_version', 'corrected_bib', 'write_id', 'evidence'];
      return answer((await asStaff(account, 'select public.correct_measured_bib($1,$2,$3,$4,$5,$6) as id',
        keys.map((key) => args[key])))[0].id);
    }
    if (resource === '/rest/v1/rpc/record_unmeasured_place') {
      const args = await bodyOf(req);
      const keys = ['wave_id', 'write_id', 'rider_bib', 'anchor_id', 'anchor_version', 'evidence'];
      return answer((await asStaff(account, 'select public.record_unmeasured_place($1,$2,$3,$4,$5,$6) as id',
        keys.map((key) => args[key])))[0].id);
    }
    if (resource === '/rest/v1/device_wave_events') {
      assert.equal(account, timer);
      const row = await bodyOf(req);
      const keys = ['client_id', 'race_id', 'device_id', 'kind', 'crossing_count', 'last_seq', 'captured_at_ms', 'source', 'entered_by'];
      await asStaff(account,
        `insert into public.device_wave_events (${keys.join(',')})
         values (${keys.map((_, i) => '$' + (i + 1)).join(',')})
         on conflict (client_id,race_id,device_id,entered_by) do nothing`, keys.map((key) => row[key]));
      return answer(null, 201);
    }
    return answer({ message: 'Unknown fixture endpoint' }, 404);
  } catch (error) {
    console.error(error.code ?? error.message);
    // The real API passes the app's own refusals on with their code.
    if (/^P00\d\d$/.test(error.code)) return answer({ code: error.code, message: error.message }, 400);
    return answer({ message: 'Fixture request failed' }, 500);
  }
}).listen(3155, '127.0.0.1');
