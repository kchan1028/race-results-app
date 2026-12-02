// @covers src/client/outbox/**
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import ts from 'typescript';
import type { openTimingOutbox } from '../../src/client/outbox';

declare global {
  interface Window {
    openTimingOutbox: typeof openTimingOutbox;
  }
}

const source = readFileSync('src/client/outbox/index.ts', 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});

test.beforeEach(async ({ page }) => {
  await page.route('**/timing-outbox-fixture.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: outputText }));
  await page.route('**/timing-outbox-fixture.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script type="module">
        import { openTimingOutbox } from './timing-outbox-fixture.js';
        window.openTimingOutbox = openTimingOutbox;
      </script>`,
    }));
  await page.goto('/timing-outbox-fixture.html');
  await page.waitForFunction(() => typeof window.openTimingOutbox === 'function');
});

test('offline writes survive reload and keep the correction behind its original @smoke', async ({
  context,
  page,
}) => {
  await context.setOffline(true);
  const before = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const original = {
      clientId: 'first', raceId: 'fixture-wave', kind: 'crossing' as const,
      payload: { crossingId: 'crossing-1', version: 1, bib: 101 },
    };
    await outbox.append(original);
    await outbox.append({
      ...original, clientId: 'correction', payload: { ...original.payload, version: 2, bib: 102 },
    });
    await outbox.append({ ...original, payload: { ...original.payload, bib: 999 } });
    await outbox.append({
      clientId: 'end-wave', raceId: 'fixture-wave', kind: 'device_wave_event',
      payload: { kind: 'end', crossingCount: 1 },
    });
    const pending = await outbox.pending();
    outbox.close();
    return pending;
  });
  expect(before.map(({ clientId }) => clientId)).toEqual(['first', 'correction', 'end-wave']);
  expect(before[0].payload.bib).toBe(101);

  await context.setOffline(false);
  await page.reload();
  await page.waitForFunction(() => typeof window.openTimingOutbox === 'function');
  const after = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const beforeRemoval = await outbox.pending();
    await outbox.removeAcknowledged('first');
    await outbox.removeAcknowledged('first');
    const afterRemoval = await outbox.pending();
    outbox.close();
    return { beforeRemoval, afterRemoval };
  });

  expect(after.beforeRemoval).toEqual(before);
  expect(after.afterRemoval).toEqual(before.slice(1));
});

test('a write that cannot be cloned fails without changing the durable queue', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const failed = await outbox.append({
      clientId: 'bad', raceId: 'fixture-wave', kind: 'crossing',
      payload: { uncloneable: () => 1 },
    }).then(() => false, (error: DOMException) => error.name === 'DataCloneError');
    const pending = await outbox.pending();
    outbox.close();
    return { failed, pending };
  });
  expect(results).toEqual({ failed: true, pending: [] });
});

test('a blank client or race id is refused and the writes already queued stay in order', async ({
  page,
}) => {
  const results = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const kept = {
      clientId: 'kept', raceId: 'fixture-wave', kind: 'crossing' as const,
      payload: { crossingId: 'crossing-kept', version: 1, bib: 101 },
    };
    await outbox.append(kept);
    const refuse = async (clientId: string, raceId: string) => {
      try {
        await outbox.append({ ...kept, clientId, raceId, payload: { bib: 0 } });
        return 'accepted';
      } catch (error) {
        return error instanceof TypeError ? error.message : 'other';
      }
    };
    const blankClient = await refuse('  ', 'fixture-wave');
    const blankRace = await refuse('later', '');
    await outbox.append({
      clientId: 'after-refusal', raceId: 'fixture-wave', kind: 'device_wave_event',
      payload: { kind: 'end', crossingCount: 1 },
    });
    const pending = await outbox.pending();
    outbox.close();
    return { blankClient, blankRace, pending };
  });

  expect(results.blankClient).toBe('An outbox write needs a client ID and a race ID');
  expect(results.blankRace).toBe('An outbox write needs a client ID and a race ID');
  expect(results.pending.map(({ clientId }) => clientId)).toEqual(['kept', 'after-refusal']);
  expect(results.pending[0].payload).toEqual({ crossingId: 'crossing-kept', version: 1, bib: 101 });
  expect(results.pending[0].sequence).toBeLessThan(results.pending[1].sequence);
});

test('a clone failure leaves earlier writes queued', async ({ page }) => {
  const pending = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.append({
      clientId: 'kept', raceId: 'fixture-wave', kind: 'crossing',
      payload: { crossingId: 'crossing-kept', version: 1, bib: 101 },
    });
    const failed = await outbox.append({
      clientId: 'bad', raceId: 'fixture-wave', kind: 'crossing',
      payload: { uncloneable: () => 1 },
    }).then(() => false, (error: DOMException) => error.name === 'DataCloneError');
    const queued = await outbox.pending();
    outbox.close();
    return { failed, queued };
  });

  expect(pending.failed).toBe(true);
  expect(pending.queued).toHaveLength(1);
  expect(pending.queued[0].clientId).toBe('kept');
  expect(pending.queued[0].payload).toEqual({ crossingId: 'crossing-kept', version: 1, bib: 101 });
});

test('acknowledging one client id leaves the writes ahead of and behind it', async ({ page }) => {
  const pending = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.append({
      clientId: 'original', raceId: 'road', kind: 'crossing',
      payload: { bib: 101, version: 1 },
    });
    await outbox.append({
      clientId: 'correction', raceId: 'road', kind: 'crossing',
      payload: { bib: 101, version: 2 },
    });
    await outbox.append({
      clientId: 'later', raceId: 'crit', kind: 'device_wave_event',
      payload: { kind: 'end', crossingCount: 2 },
    });
    await outbox.removeAcknowledged('correction');
    await outbox.removeAcknowledged('does-not-exist');
    const queued = await outbox.pending();
    outbox.close();
    return queued;
  });

  expect(pending.map(({ clientId, raceId, kind }) => ({ clientId, raceId, kind }))).toEqual([
    { clientId: 'original', raceId: 'road', kind: 'crossing' },
    { clientId: 'later', raceId: 'crit', kind: 'device_wave_event' },
  ]);
  expect(pending[0].sequence).toBeLessThan(pending[1].sequence);
  expect(pending[0].payload).toEqual({ bib: 101, version: 1 });
  expect(pending[1].payload).toEqual({ kind: 'end', crossingCount: 2 });
});
