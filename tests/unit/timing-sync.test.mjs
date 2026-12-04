import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

async function loadOutboxModule(file) {
  const source = readFileSync(new URL(`../../src/client/outbox/${file}`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
}

const { createTimingSync } = await loadOutboxModule('sync.ts');
const { createSupabaseTimingSender } = await loadOutboxModule('supabase.ts');

function fixtureOutbox(clientIds) {
  let writes = clientIds.map((clientId) => ({ clientId }));
  return {
    async pending() {
      return [...writes];
    },
    async removeAcknowledged(clientId) {
      writes = writes.filter((entry) => entry.clientId !== clientId);
    },
  };
}

test('Supabase timing writes map queued fields without sending queue or server metadata', async () => {
  const requests = [];
  const send = createSupabaseTimingSender({
    from: (table) => ({
      upsert(row, options) {
        requests.push({ table, row, options });
        return Promise.resolve({ error: null });
      },
    }),
  });

  await send({
    clientId: 'crossing-write', raceId: 'wave', kind: 'crossing', sequence: 77,
    payload: {
      crossingId: 'crossing', version: 1, deviceId: 'phone', operatorId: 'timer', source: 'manual',
      state: 'accepted', bib: null, capturedAtMs: 1_000, crossedAtMs: 997, clockOffsetMs: -3,
      deviceSeq: 4, receivedAt: 'ignored', race_id: 'ignored', client_id: 'ignored',
    },
  });
  await send({
    clientId: 'end-write', raceId: 'wave', kind: 'device_wave_event', sequence: 78,
    payload: {
      kind: 'end', deviceId: 'phone', enteredBy: 'timer', source: 'device', capturedAtMs: 2_000,
      crossingCount: 4, lastSeq: 4, received_at: 'ignored',
    },
  });

  const options = (writer) => ({ onConflict: `client_id,race_id,device_id,${writer}`, ignoreDuplicates: true });
  assert.deepEqual(requests, [
    {
      table: 'crossings', options: options('operator_id'),
      row: {
        client_id: 'crossing-write', race_id: 'wave', crossing_id: 'crossing', version: 1,
        device_id: 'phone', operator_id: 'timer', source: 'manual', state: 'accepted', bib: null,
        captured_at_ms: 1_000, crossed_at_ms: 997, clock_offset_ms: -3, device_seq: 4,
      },
    },
    {
      table: 'device_wave_events', options: options('entered_by'),
      row: {
        client_id: 'end-write', race_id: 'wave', kind: 'end', device_id: 'phone', entered_by: 'timer',
        source: 'device', captured_at_ms: 2_000, crossing_count: 4, last_seq: 4,
      },
    },
  ]);
});

test('a Supabase error leaves the rejected write and the finish report queued for retry', async () => {
  const { removeAcknowledged, pending } = fixtureOutbox(['crossing', 'report']);
  const refusal = { code: '42501', message: 'Timing write refused' };
  const requests = [];
  const send = createSupabaseTimingSender({
    from: (table) => ({
      async upsert(row) {
        requests.push([table, row.client_id]);
        return { error: requests.length === 1 ? refusal : null };
      },
    }),
  });
  const sync = createTimingSync({
    removeAcknowledged,
    async pending() {
      return (await pending()).map(({ clientId }) => ({
        clientId, raceId: 'wave', kind: clientId === 'crossing' ? 'crossing' : 'device_wave_event', payload: {},
      }));
    },
  }, send);

  assert.deepEqual(await sync.flush(), {
    status: 'blocked', acknowledged: 0, clientId: 'crossing', error: refusal,
  });
  assert.deepEqual(await pending(), [{ clientId: 'crossing' }, { clientId: 'report' }]);
  assert.deepEqual(await sync.flush(), { status: 'complete', acknowledged: 2 });
  assert.deepEqual(requests, [['crossings', 'crossing'], ['crossings', 'crossing'], ['device_wave_events', 'report']]);
  assert.deepEqual(await pending(), []);
});

test('overlapping flush requests share one attempt and wait for acknowledgment', async () => {
  const outbox = fixtureOutbox(['crossing', 'correction']);
  let acknowledge;
  const firstReceipt = new Promise((resolve) => { acknowledge = resolve; });
  const attempts = [];
  const timingSync = createTimingSync(outbox, async ({ clientId }) => {
    attempts.push(clientId);
    if (clientId === 'crossing') await firstReceipt;
  });

  const flush = timingSync.flush();
  assert.equal(timingSync.flush(), flush);
  await Promise.resolve();
  assert.deepEqual(attempts, ['crossing']);
  assert.deepEqual((await outbox.pending()).map(({ clientId }) => clientId), ['crossing', 'correction']);

  acknowledge();
  assert.deepEqual(await flush, { status: 'complete', acknowledged: 2 });
  assert.deepEqual(attempts, ['crossing', 'correction']);
  assert.deepEqual(await outbox.pending(), []);
});

test('a lost receipt leaves the original write and later corrections queued for a retry', async () => {
  const outbox = fixtureOutbox(['crossing', 'correction', 'end-report']);
  const serverRows = new Set();
  const attempts = [];
  const lostReceipt = Error('Connection closed before receipt');
  let firstRequest = true;
  const timingSync = createTimingSync(outbox, async ({ clientId }) => {
    attempts.push(clientId);
    serverRows.add(clientId);
    if (firstRequest) {
      firstRequest = false;
      throw lostReceipt;
    }
  });

  assert.deepEqual(await timingSync.flush(), {
    status: 'blocked', acknowledged: 0, clientId: 'crossing', error: lostReceipt,
  });
  assert.deepEqual(attempts, ['crossing']);
  assert.equal((await outbox.pending()).length, 3);

  assert.deepEqual(await timingSync.flush(), { status: 'complete', acknowledged: 3 });
  assert.deepEqual(attempts, ['crossing', 'crossing', 'correction', 'end-report']);
  assert.equal(serverRows.size, 3);
  assert.deepEqual(await outbox.pending(), []);
});

test('failed local acknowledgment removal keeps the write retryable', async () => {
  const outbox = fixtureOutbox(['crossing', 'correction']);
  const storageError = new Error('Storage transaction aborted');
  let failRemoval = true;
  const attempts = [];
  const timingSync = createTimingSync({
    ...outbox,
    async removeAcknowledged(clientId) {
      if (failRemoval) {
        failRemoval = false;
        throw storageError;
      }
      await outbox.removeAcknowledged(clientId);
    },
  }, async ({ clientId }) => {
    attempts.push(clientId);
  });

  assert.deepEqual(await timingSync.flush(), {
    status: 'blocked', acknowledged: 0, clientId: 'crossing', error: storageError,
  });
  assert.deepEqual((await outbox.pending()).map(({ clientId }) => clientId), ['crossing', 'correction']);
  assert.deepEqual(await timingSync.flush(), { status: 'complete', acknowledged: 2 });
  assert.deepEqual(attempts, ['crossing', 'crossing', 'correction']);
});
