// @covers src/client/outbox/**
// @covers src/shared/engine/**
// Synthetic timing rehearsal from docs/testing/test-plan.md#automated-timing-rehearsal.
// Playwright plays the timer and the judge against the real outbox, sync, sender and engine
// modules. The production console runs the same scenario once it exists.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ts from 'typescript';
import { syntheticRaces } from '../fixtures/synthetic-races.mjs';

const modules = {
  outbox: 'src/client/outbox/index.ts',
  sync: 'src/client/outbox/sync.ts',
  sender: 'src/client/outbox/supabase.ts',
  inputs: 'src/shared/engine/result-inputs.ts',
  order: 'src/shared/engine/crossing-order.ts',
};
const compiled = Object.fromEntries(Object.entries(modules).map(([name, path]) => [name,
  ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText]));

type Criterium = Extract<(typeof syntheticRaces)[number], { rulings: unknown }>;
const race = syntheticRaces.find((fixture): fixture is Criterium => 'rulings' in fixture)!;
const finalLap = (bib: number) => race.crossings.find(({ id }) => id === `${race.eventId}-${bib}-${race.lapCount}`)!;
const ruling = race.rulings[0];
const rehearsal = {
  raceId: race.eventId,
  deviceId: 'fixture-phone',
  operatorId: 'fixture-timer',
  measured: [101, 103].map((bib) => ({ bib, crossingId: finalLap(bib).id, crossedAtMs: finalLap(bib).timestampMs })),
  ruling: {
    bib: ruling.bib,
    crossingId: `${race.eventId}-${ruling.bib}-video`,
    insertBeforeCrossingId: finalLap(ruling.beforeBib).id,
    capturedAtMs: race.gunTimeMs + 3_600_000,
  },
};

type ServerRow = Record<string, unknown> & { client_id: string };

// The fake server keeps the first row per client ID, like the sender's ignore-duplicates upsert.
// Routes still see requests while the context is offline, so the server refuses them itself.
async function startFakeServer(page: Page, { loseFirstReply = false } = {}) {
  const server = { rows: new Map<string, ServerRow>(), attempts: [] as string[], offline: false };
  const { rows } = server;
  let replyLost = !loseFirstReply;
  await page.route('**/rehearsal-api/crossings', async (route) => {
    if (server.offline) {
      await route.abort('internetdisconnected');
      return;
    }
    const row = route.request().postDataJSON() as ServerRow;
    server.attempts.push(row.client_id);
    if (!rows.has(row.client_id)) rows.set(row.client_id, row);
    if (!replyLost) {
      replyLost = true;
      await route.abort('connectionreset');
      return;
    }
    await route.fulfill({ json: { error: null } });
  });
  return server;
}

async function openRehearsalPage(page: Page) {
  for (const [name, body] of Object.entries(compiled)) {
    await page.route(`**/rehearsal/${name}.js`, (route) => route.fulfill({ contentType: 'text/javascript', body }));
  }
  await page.route('**/rehearsal/console.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<script type="module">
      import { openTimingOutbox } from './outbox.js';
      import { createTimingSync } from './sync.js';
      import { createSupabaseTimingSender } from './sender.js';
      import { selectScoringCrossings } from './inputs.js';
      import { orderCrossings } from './order.js';
      const client = { from: (table) => ({ async upsert(row) {
        const response = await fetch('/rehearsal-api/' + table, { method: 'POST', body: JSON.stringify(row) });
        return response.json();
      } }) };
      window.rehearsal = {
        openTimingOutbox, createTimingSync, selectScoringCrossings, orderCrossings,
        send: createSupabaseTimingSender(client),
      };
    </script>`,
  }));
  await page.goto('/rehearsal/console.html');
  await page.waitForFunction(() => 'rehearsal' in window);
}

function pendingClientIds(page: Page) {
  return page.evaluate(async () => {
    const outbox = await window.rehearsal.openTimingOutbox();
    const ids = (await outbox.pending()).map(({ clientId }) => clientId);
    outbox.close();
    return ids;
  });
}

function flush(page: Page) {
  return page.evaluate(async () => {
    const { openTimingOutbox, createTimingSync, send } = window.rehearsal;
    const outbox = await openTimingOutbox();
    const result = await createTimingSync(outbox, send).flush();
    outbox.close();
    return result.status;
  });
}

declare global {
  interface Window {
    rehearsal: {
      openTimingOutbox: typeof import('../../src/client/outbox').openTimingOutbox;
      createTimingSync: typeof import('../../src/client/outbox/sync').createTimingSync;
      send: ReturnType<typeof import('../../src/client/outbox/supabase').createSupabaseTimingSender>;
      selectScoringCrossings: typeof import('../../src/shared/engine/result-inputs').selectScoringCrossings;
      orderCrossings: typeof import('../../src/shared/engine/crossing-order').orderCrossings;
    };
  }
}

test('the synthetic criterium finish survives offline timing and places the video ruling @smoke', async ({ page, context }) => {
  const server = await startFakeServer(page, { loseFirstReply: true });
  const setOffline = async (offline: boolean) => {
    server.offline = offline;
    await context.setOffline(offline);
  };
  await openRehearsalPage(page);

  await test.step('1. offline, the timer records 101 and 103 and both stay queued', async () => {
    await setOffline(true);
    await page.evaluate(async ({ raceId, deviceId, operatorId, measured }) => {
      const outbox = await window.rehearsal.openTimingOutbox();
      for (const { bib, crossingId, crossedAtMs } of measured) {
        const payload = {
          deviceId, source: 'manual' as const, version: 1 as const, crossingId, bib, crossedAtMs,
          capturedAtMs: crossedAtMs, state: 'accepted', operatorId, deleted: false,
        };
        await outbox.appendCapture({ clientId: `${crossingId}-capture`, raceId, kind: 'crossing', payload });
      }
      outbox.close();
    }, rehearsal);
    expect(await flush(page)).toBe('blocked');
    await page.reload();
    expect(await pendingClientIds(page)).toEqual(rehearsal.measured.map(({ crossingId }) => `${crossingId}-capture`));
    expect(server.rows.size).toBe(0);
  });

  await test.step('2. back online, the queue drains and each crossing is stored once', async () => {
    await setOffline(false);
    const [first, second] = rehearsal.measured.map(({ crossingId }) => `${crossingId}-capture`);
    expect(await flush(page)).toBe('blocked');
    expect(await pendingClientIds(page)).toEqual([first, second]);
    expect(await flush(page)).toBe('complete');
    expect(server.attempts).toEqual([first, first, second]);
    expect(await pendingClientIds(page)).toEqual([]);
    expect([...server.rows.values()].map(({ bib }) => bib)).toEqual([101, 103]);
  });

  await test.step('3. the judge places 102 between 101 and 103 from video with no measured time', async () => {
    await page.evaluate(async ({ raceId, deviceId, operatorId, ruling }) => {
      const outbox = await window.rehearsal.openTimingOutbox();
      await outbox.append({
        clientId: `${ruling.crossingId}-placement`, raceId, kind: 'crossing',
        payload: {
          deviceId, source: 'manual', version: 1, crossingId: ruling.crossingId, bib: ruling.bib,
          crossedAtMs: null, capturedAtMs: ruling.capturedAtMs, state: 'accepted', operatorId,
          deleted: false, insertBeforeCrossingId: ruling.insertBeforeCrossingId, insertBeforeVersion: 1,
        },
      });
      outbox.close();
    }, rehearsal);
    expect(await flush(page)).toBe('complete');
    const placement = [...server.rows.values()].find(({ bib }) => bib === ruling.bib);
    expect(placement).toMatchObject({ crossed_at_ms: null, insert_before_crossing_id: rehearsal.ruling.insertBeforeCrossingId });
  });

  await test.step('4. the stored finish matches the fixture order', async () => {
    const order = await page.evaluate(({ raceId, rows }) => {
      const { selectScoringCrossings, orderCrossings } = window.rehearsal;
      const scoring = selectScoringCrossings(raceId, rows.map((row) => ({
        race_id: row.race_id as string, crossing_id: row.crossing_id as string, version: row.version as number,
        state: row.state as string, deleted: row.deleted as boolean, bib: row.bib as number,
        crossed_at_ms: row.crossed_at_ms as number | null, captured_at_ms: row.captured_at_ms as number,
        insert_before_crossing_id: (row.insert_before_crossing_id ?? null) as string | null,
      })));
      return orderCrossings(scoring).map(({ bib }) => bib);
    }, { raceId: rehearsal.raceId, rows: [...server.rows.values()] });
    expect(order).toEqual(race.expected.finishOrderPrefixAfterRuling);
  });
});
