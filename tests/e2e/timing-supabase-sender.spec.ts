// @covers src/client/outbox/supabase.ts
// @covers src/client/outbox/sync.ts
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import ts from 'typescript';

function browserModule(file: string): string {
  return ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const senderSource = browserModule('src/client/outbox/supabase.ts');
const syncSource = browserModule('src/client/outbox/sync.ts');

const duplicateKey = { onConflict: 'client_id', ignoreDuplicates: true } as const;

type UpsertOptions = { onConflict: 'client_id'; ignoreDuplicates: true };

type QueuedWrite = {
  clientId: string;
  raceId: string;
  kind: string;
  sequence?: number;
  payload: Record<string, unknown>;
};

type SyncView =
  | { status: 'complete'; acknowledged: number }
  | { status: 'blocked'; acknowledged: number; clientId: string; errorMessage: string };

type RawSyncResult =
  | { status: 'complete'; acknowledged: number }
  | { status: 'blocked'; acknowledged: number; clientId: string; error: unknown };

type TimingHost = {
  __createSupabaseTimingSender: (client: {
    from(table: string): {
      upsert(row: Record<string, unknown>, options: UpsertOptions): Promise<{ error: unknown }>;
    };
  }) => (write: QueuedWrite) => Promise<void>;
  __createTimingSync: (
    outbox: {
      pending: () => Promise<QueuedWrite[]>;
      removeAcknowledged: (clientId: string) => Promise<void>;
    },
    send: (write: QueuedWrite) => Promise<void>,
  ) => { flush: () => Promise<RawSyncResult> };
  __syncView: (result: RawSyncResult) => SyncView;
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async ({ sender, sync }) => {
    const harness = `${sender}\n${sync}\n
window.__createSupabaseTimingSender = createSupabaseTimingSender;
window.__createTimingSync = createTimingSync;
window.__syncView = (result) => {
  if (result.status === 'complete') {
    return { status: 'complete', acknowledged: result.acknowledged };
  }
  const errorMessage = result.error instanceof Error ? result.error.message : String(result.error);
  return {
    status: 'blocked',
    acknowledged: result.acknowledged,
    clientId: result.clientId,
    errorMessage,
  };
};
`;
    const url = URL.createObjectURL(new Blob([harness], { type: 'text/javascript' }));
    await import(url);
  }, { sender: senderSource, sync: syncSource });
  await expect.poll(() => page.evaluate(() => typeof (window as typeof window & TimingHost).__createSupabaseTimingSender)).toBe('function');
});

test('queued timing writes map to Supabase rows and ignore duplicate client ids @smoke', async ({ page }) => {
  const requests = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const seen: { table: string; row: Record<string, unknown>; options: UpsertOptions }[] = [];
    const send = host.__createSupabaseTimingSender({
      from(table) {
        return {
          upsert(row, options) {
            seen.push({ table, row, options });
            return Promise.resolve({ error: null });
          },
        };
      },
    });

    await send({
      clientId: 'crossing-write',
      raceId: 'wave',
      kind: 'crossing',
      sequence: 77,
      payload: {
        crossingId: 'crossing',
        version: 1,
        deviceId: 'phone',
        operatorId: 'timer',
        source: 'manual',
        state: 'accepted',
        bib: null,
        capturedAtMs: 1000,
        crossedAtMs: 997,
        clockOffsetMs: -3,
        deviceSeq: 4,
        receivedAt: 'ignored',
        race_id: 'ignored',
        client_id: 'ignored',
      },
    });
    await send({
      clientId: 'correction-write',
      raceId: 'wave',
      kind: 'crossing',
      sequence: 78,
      payload: {
        crossingId: 'crossing',
        version: 2,
        deviceId: 'phone',
        source: 'manual',
        state: 'accepted',
        capturedAtMs: 1100,
        confidence: 0.4,
        mediaReference: 'clip',
        deleted: false,
        insertBeforeCrossingId: 'anchor',
        insertBeforeVersion: 1,
      },
    });
    await send({
      clientId: 'end-write',
      raceId: 'wave',
      kind: 'device_wave_event',
      sequence: 79,
      payload: {
        kind: 'end',
        deviceId: 'phone',
        enteredBy: 'timer',
        source: 'device',
        capturedAtMs: 2000,
        crossingCount: 4,
        lastSeq: 4,
        received_at: 'ignored',
      },
    });

    return seen;
  });

  expect(requests).toEqual([
    {
      table: 'crossings',
      options: duplicateKey,
      row: {
        client_id: 'crossing-write',
        race_id: 'wave',
        crossing_id: 'crossing',
        version: 1,
        device_id: 'phone',
        operator_id: 'timer',
        source: 'manual',
        state: 'accepted',
        bib: null,
        captured_at_ms: 1000,
        crossed_at_ms: 997,
        clock_offset_ms: -3,
        device_seq: 4,
      },
    },
    {
      table: 'crossings',
      options: duplicateKey,
      row: {
        client_id: 'correction-write',
        race_id: 'wave',
        crossing_id: 'crossing',
        version: 2,
        device_id: 'phone',
        source: 'manual',
        state: 'accepted',
        captured_at_ms: 1100,
        confidence: 0.4,
        media_reference: 'clip',
        deleted: false,
        insert_before_crossing_id: 'anchor',
        insert_before_version: 1,
      },
    },
    {
      table: 'device_wave_events',
      options: duplicateKey,
      row: {
        client_id: 'end-write',
        race_id: 'wave',
        kind: 'end',
        device_id: 'phone',
        entered_by: 'timer',
        source: 'device',
        captured_at_ms: 2000,
        crossing_count: 4,
        last_seq: 4,
      },
    },
  ]);
});

test('a refused Supabase write stays queued with the later finish report and retries in order @smoke', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const queued = ['crossing', 'report'];
    const requests: { table: string; clientId: unknown; raceId: unknown; options: UpsertOptions }[] = [];
    const refusal = { code: '42501', message: 'Timing write refused' };
    const send = host.__createSupabaseTimingSender({
      from(table) {
        return {
          async upsert(row, options) {
            requests.push({ table, clientId: row.client_id, raceId: row.race_id, options });
            return { error: requests.length === 1 ? refusal : null };
          },
        };
      },
    });
    const sync = host.__createTimingSync({
      async pending() {
        return queued.map((clientId) => ({
          clientId,
          raceId: 'wave',
          kind: clientId === 'crossing' ? 'crossing' : 'device_wave_event',
          payload: {},
        }));
      },
      async removeAcknowledged(clientId) {
        const index = queued.indexOf(clientId);
        if (index !== -1) queued.splice(index, 1);
      },
    }, send);

    const blocked = await sync.flush();
    const pendingAfterRefusal = [...queued];
    const retried = host.__syncView(await sync.flush());

    return {
      blocked,
      pendingAfterRefusal,
      retried,
      requests,
      pending: [...queued],
    };
  });

  expect(observed.blocked).toEqual({
    status: 'blocked',
    acknowledged: 0,
    clientId: 'crossing',
    error: { code: '42501', message: 'Timing write refused' },
  });
  expect(observed.pendingAfterRefusal).toEqual(['crossing', 'report']);
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.requests).toEqual([
    { table: 'crossings', clientId: 'crossing', raceId: 'wave', options: duplicateKey },
    { table: 'crossings', clientId: 'crossing', raceId: 'wave', options: duplicateKey },
    { table: 'device_wave_events', clientId: 'report', raceId: 'wave', options: duplicateKey },
  ]);
  expect(observed.pending).toEqual([]);
});

test('an unsupported timing write is rejected before Supabase is called', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    let calls = 0;
    const send = host.__createSupabaseTimingSender({
      from() {
        calls += 1;
        return { upsert: () => Promise.resolve({ error: null }) };
      },
    });
    let message = '';
    try {
      await send({ clientId: 'placement-write', raceId: 'wave', kind: 'placement', payload: { bib: '12' } });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    return { calls, message };
  });

  expect(observed.calls).toBe(0);
  expect(observed.message).toBe('Unsupported timing write kind');
});

test('a missing acknowledgment leaves the queued write in place', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const queued = ['crossing'];
    const send = host.__createSupabaseTimingSender({
      from() {
        return { upsert: () => Promise.resolve({}) };
      },
    });
    const sync = host.__createTimingSync({
      async pending() {
        return queued.map((clientId) => ({
          clientId,
          raceId: 'wave',
          kind: 'crossing',
          payload: { deviceId: 'phone' },
        }));
      },
      async removeAcknowledged(clientId) {
        const index = queued.indexOf(clientId);
        if (index !== -1) queued.splice(index, 1);
      },
    }, send);

    const blocked = host.__syncView(await sync.flush());
    return { blocked, pending: [...queued] };
  });

  expect(observed.blocked).toEqual({
    status: 'blocked',
    acknowledged: 0,
    clientId: 'crossing',
    errorMessage: 'Missing timing write acknowledgment',
  });
  expect(observed.pending).toEqual(['crossing']);
});
