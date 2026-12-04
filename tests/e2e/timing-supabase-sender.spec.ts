// @covers src/client/outbox/supabase.ts
// @covers src/client/outbox/sync.ts
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import ts from 'typescript';

import type { TimingWrite } from '../../src/client/outbox';
import type { createTimingSync } from '../../src/client/outbox/sync';
import type { createSupabaseTimingSender } from '../../src/client/outbox/supabase';

type Client = Parameters<typeof createSupabaseTimingSender>[0];
type Upsert = ReturnType<Client['from']>['upsert'];
type Options = Parameters<Upsert>[1];
type Request = { table: string; row: Record<string, unknown>; options: Options };
type Outbox = Parameters<typeof createTimingSync<TimingWrite>>[0];

declare global {
  interface Window {
    createSupabaseTimingSender: typeof createSupabaseTimingSender;
    createTimingSync: typeof createTimingSync;
    fixtureTimingOutbox: (writes: TimingWrite[]) => Outbox;
  }
}

const sources = ['supabase.ts', 'sync.ts'].map((file) =>
  ts.transpileModule(readFileSync(`src/client/outbox/${file}`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText,
);
const crossingKey: Options = { onConflict: 'client_id,race_id,device_id,operator_id', ignoreDuplicates: true };
const reportKey: Options = { onConflict: 'client_id,race_id,device_id,entered_by', ignoreDuplicates: true };

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (modules) => {
    const harness = `${modules.join('\n')}
      window.createSupabaseTimingSender = createSupabaseTimingSender;
      window.createTimingSync = createTimingSync;
      window.fixtureTimingOutbox = (writes) => ({
        async pending() { return [...writes]; },
        async removeAcknowledged(id) {
          const index = writes.findIndex((write) => write.clientId === id);
          if (index !== -1) writes.splice(index, 1);
        },
      });
    `;
    const url = URL.createObjectURL(new Blob([harness], { type: 'text/javascript' }));
    try {
      await import(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }, sources);
});

test('queued originals, corrections and finish reports map to insert-only requests @smoke', async ({ page }) => {
  const writes = [
    {
      clientId: 'crossing-write', raceId: 'wave', kind: 'crossing', sequence: 77,
      payload: {
        crossingId: 'crossing', version: 1, source: 'manual', state: 'accepted',
        deviceId: 'phone', operatorId: 'timer', bib: null, deviceSeq: 4,
        capturedAtMs: 1_000, crossedAtMs: 997, clockOffsetMs: -3,
        receivedAt: 'ignored', race_id: 'ignored', client_id: 'ignored',
      },
    },
    {
      clientId: 'correction-write', raceId: 'wave', kind: 'crossing', sequence: 78,
      payload: {
        crossingId: 'crossing', version: 2, source: 'manual', state: 'accepted',
        deviceId: 'phone', operatorId: 'timer', capturedAtMs: 1_100, clockOffsetMs: -3,
        bib: null, deleted: false, unresolvedSprint: true,
        confidence: 0.4, mediaReference: 'clip', insertBeforeCrossingId: 'anchor', insertBeforeVersion: 1,
      },
    },
    {
      clientId: 'end-write', raceId: 'wave', kind: 'device_wave_event', sequence: 79,
      payload: {
        kind: 'end', deviceId: 'phone', enteredBy: 'timer', source: 'device',
        capturedAtMs: 2_000, crossingCount: 4, lastSeq: 4, received_at: 'ignored',
      },
    },
  ] satisfies (TimingWrite & { sequence: number })[];
  const requests = await page.evaluate(async (queued) => {
    const seen: Request[] = [];
    const send = window.createSupabaseTimingSender({
      from: (table) => ({
        async upsert(row, options) {
          seen.push({ table, row, options });
          return { error: null };
        },
      }),
    });

    for (const write of queued) await send(write);
    return seen;
  }, writes);

  expect(requests).toEqual([
    {
      table: 'crossings', options: crossingKey,
      row: {
        client_id: 'crossing-write', race_id: 'wave', crossing_id: 'crossing', version: 1,
        device_id: 'phone', operator_id: 'timer', source: 'manual', state: 'accepted',
        bib: null, captured_at_ms: 1_000, crossed_at_ms: 997, clock_offset_ms: -3, device_seq: 4,
      },
    },
    {
      table: 'crossings', options: crossingKey,
      row: {
        client_id: 'correction-write', race_id: 'wave', crossing_id: 'crossing', version: 2,
        device_id: 'phone', operator_id: 'timer', source: 'manual', state: 'accepted',
        captured_at_ms: 1_100, clock_offset_ms: -3, bib: null, deleted: false,
        confidence: 0.4, media_reference: 'clip', unresolved_sprint: true,
        insert_before_crossing_id: 'anchor', insert_before_version: 1,
      },
    },
    {
      table: 'device_wave_events', options: reportKey,
      row: {
        client_id: 'end-write', race_id: 'wave', kind: 'end', device_id: 'phone', entered_by: 'timer',
        source: 'device', captured_at_ms: 2_000, crossing_count: 4, last_seq: 4,
      },
    },
  ]);
});

test('a refused Supabase write and the finish report retry in order @smoke', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const queued: TimingWrite[] = [
      { clientId: 'crossing', raceId: 'wave', kind: 'crossing', payload: {} },
      { clientId: 'report', raceId: 'wave', kind: 'device_wave_event', payload: {} },
    ];
    const requests: Request[] = [];
    const refusal = { code: '42501', message: 'Timing write refused' };
    const send = window.createSupabaseTimingSender({
      from: (table) => ({
        async upsert(row, options) {
          requests.push({ table, row, options });
          return { error: requests.length === 1 ? refusal : null };
        },
      }),
    });
    const outbox = window.fixtureTimingOutbox(queued);
    const sync = window.createTimingSync(outbox, send);
    const blocked = await sync.flush();
    const pendingAfterRefusal = (await outbox.pending()).map(({ clientId }) => clientId);
    const retried = await sync.flush();
    return { blocked, pendingAfterRefusal, retried, requests, pending: await outbox.pending() };
  });

  expect(observed.blocked).toEqual({
    status: 'blocked', acknowledged: 0, clientId: 'crossing',
    error: { code: '42501', message: 'Timing write refused' },
  });
  expect(observed.pendingAfterRefusal).toEqual(['crossing', 'report']);
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  const crossing = { table: 'crossings', row: { client_id: 'crossing', race_id: 'wave' }, options: crossingKey };
  expect(observed.requests).toEqual([
    crossing, crossing,
    { table: 'device_wave_events', row: { client_id: 'report', race_id: 'wave' }, options: reportKey },
  ]);
  expect(observed.pending).toEqual([]);
});

test('unsupported writes fail before Supabase is called', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    let calls = 0;
    const send = window.createSupabaseTimingSender({
      from() {
        calls += 1;
        return { upsert: async () => ({ error: null }) };
      },
    });
    const write = { clientId: 'placement', raceId: 'wave', kind: 'placement', payload: { bib: '12' } };
    const message = await send(write as TimingWrite).catch((error: Error) => error.message);
    return { calls, message };
  });

  expect(observed).toEqual({ calls: 0, message: 'Unsupported timing write kind' });
});

test('a missing acknowledgment leaves the queued write in place', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const send = window.createSupabaseTimingSender({
      from: () => ({ upsert: async () => ({ error: undefined }) }),
    });
    const outbox = window.fixtureTimingOutbox([
      { clientId: 'crossing', raceId: 'wave', kind: 'crossing', payload: { deviceId: 'phone' } },
    ]);
    const blocked = await window.createTimingSync(outbox, send).flush();
    if (blocked.status === 'complete') return { status: blocked.status };

    const error = blocked.error instanceof Error ? blocked.error.message : String(blocked.error);
    return { ...blocked, error, pending: (await outbox.pending()).map(({ clientId }) => clientId) };
  });

  expect(observed).toEqual({
    status: 'blocked', acknowledged: 0, clientId: 'crossing',
    error: 'Missing timing write acknowledgment', pending: ['crossing'],
  });
});
