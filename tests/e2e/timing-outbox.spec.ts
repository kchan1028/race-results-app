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

test('a finish report queues the count and last sequence for its device and wave @smoke', async ({ page }) => {
  const pending = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const otherConnection = await window.openTimingOutbox();
    const original = {
      clientId: 'first', raceId: 'wave', kind: 'crossing' as const,
      payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const },
    };
    const finish = {
      clientId: 'finish', raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000,
    };
    await outbox.appendCapture(original);
    await outbox.removeAcknowledged(original.clientId);
    await outbox.appendCapture({ ...original, clientId: 'other-wave', raceId: 'other-wave' });
    await outbox.appendCapture({
      ...original, clientId: 'other-device', payload: { ...original.payload, deviceId: 'other-device' },
    });
    await outbox.append({ ...original, clientId: 'correction', payload: { ...original.payload, version: 2 } });
    await Promise.all([
      otherConnection.appendCapture({ ...original, clientId: 'before-finish' }),
      outbox.appendDeviceFinishReport(finish),
      otherConnection.appendCapture({ ...original, clientId: 'after-finish' }),
    ]);
    await outbox.appendDeviceFinishReport({ ...finish, capturedAtMs: 2_000 });
    await outbox.appendDeviceFinishReport({ ...finish, clientId: 'second-finish', capturedAtMs: 3_000 });
    const writes = await outbox.pending();
    outbox.close();
    otherConnection.close();
    return writes;
  });

  expect(pending.map(({ clientId }) => clientId)).toEqual([
    'other-wave', 'other-device', 'correction', 'before-finish', 'finish', 'after-finish', 'second-finish',
  ]);
  expect(pending[4]).toMatchObject({
    raceId: 'wave', kind: 'device_wave_event',
    payload: {
      deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, source: 'device', kind: 'end',
      crossingCount: 2, lastSeq: 2,
    },
  });
  expect(pending[6].payload).toMatchObject({ crossingCount: 3, lastSeq: 3 });
});

test('a device that recorded no crossings can queue a zero finish report', async ({ page }) => {
  const pending = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendDeviceFinishReport({
      clientId: 'empty-finish', raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 0,
    });
    const writes = await outbox.pending();
    outbox.close();
    return writes;
  });

  expect(pending).toHaveLength(1);
  expect(pending[0].payload).toMatchObject({ crossingCount: 0, lastSeq: 0, capturedAtMs: 0 });
});

test('a finish report without a device, operator or epoch time is refused', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture({
      clientId: 'kept', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1 },
    });
    const finish = {
      clientId: 'finish', raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000,
    };
    const refuse = async (report: typeof finish) => {
      try {
        await outbox.appendDeviceFinishReport(report);
        return 'accepted';
      } catch (error) {
        return error instanceof TypeError ? error.message : 'other';
      }
    };
    const blankDevice = await refuse({ ...finish, clientId: 'blank-device', deviceId: '  ' });
    const blankOperator = await refuse({ ...finish, clientId: 'blank-operator', enteredBy: '' });
    const negativeTime = await refuse({ ...finish, clientId: 'negative-time', capturedAtMs: -1 });
    const fractionalTime = await refuse({ ...finish, clientId: 'fractional-time', capturedAtMs: 1.5 });
    const unsafeTime = await refuse({
      ...finish, clientId: 'unsafe-time', capturedAtMs: Number.MAX_SAFE_INTEGER + 1,
    });
    const blankClient = await refuse({ ...finish, clientId: '   ' });
    const blankRace = await refuse({ ...finish, clientId: 'blank-race', raceId: ' ' });
    await outbox.appendDeviceFinishReport(finish);
    const pending = await outbox.pending();
    outbox.close();
    return {
      blankDevice, blankOperator, negativeTime, fractionalTime, unsafeTime, blankClient, blankRace, pending,
    };
  });

  const refused = 'A device finish report needs a device ID, an operator ID and an epoch time in milliseconds';
  expect(results.blankDevice).toBe(refused);
  expect(results.blankOperator).toBe(refused);
  expect(results.negativeTime).toBe(refused);
  expect(results.fractionalTime).toBe(refused);
  expect(results.unsafeTime).toBe(refused);
  expect(results.blankClient).toBe('An outbox write needs a client ID and a race ID');
  expect(results.blankRace).toBe('An outbox write needs a client ID and a race ID');
  expect(results.pending.map(({ clientId }) => clientId)).toEqual(['kept', 'finish']);
  expect(results.pending[1]).toMatchObject({
    raceId: 'wave', kind: 'device_wave_event',
    payload: {
      deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, source: 'device', kind: 'end',
      crossingCount: 1, lastSeq: 1,
    },
  });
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

test('original captures keep their device sequence across concurrent saves and acknowledgments', async ({ page }) => {
  const capture = {
    clientId: 'original', raceId: 'wave', kind: 'crossing' as const,
    payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const, bib: 101 },
  };
  const before = await page.evaluate(async (write) => {
    const outbox = await window.openTimingOutbox();
    const otherConnection = await window.openTimingOutbox();
    await Promise.all([
      outbox.appendCapture(write),
      otherConnection.appendCapture({ ...write, payload: { ...write.payload, bib: 999 } }),
    ]);
    await outbox.append({
      ...write, clientId: 'correction', payload: { ...write.payload, version: 2 },
    });
    await outbox.appendCapture({ ...write, clientId: 'other-wave', raceId: 'other-wave' });
    await outbox.appendCapture({
      ...write, clientId: 'other-phone', payload: { ...write.payload, deviceId: 'other-phone' },
    });
    await otherConnection.appendCapture({ ...write, clientId: 'later' });
    const pending = await outbox.pending();
    await outbox.removeAcknowledged(write.clientId);
    outbox.close();
    otherConnection.close();
    return pending;
  }, capture);

  await page.reload();
  await page.waitForFunction(() => typeof window.openTimingOutbox === 'function');
  const after = await page.evaluate(async (write) => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture(write);
    const pending = await outbox.pending();
    outbox.close();
    return pending;
  }, capture);

  expect(before.map(({ clientId, payload }) => [clientId, payload.deviceSeq])).toEqual([
    ['original', 1], ['correction', undefined], ['other-wave', 1], ['other-phone', 1], ['later', 2],
  ]);
  expect(before[0].payload.bib).toBe(101);
  expect(after).toEqual(before.slice(1));
});

test('opening the upgraded outbox preserves version-one writes', async ({ page }) => {
  const pending = await page.evaluate(async () => {
    const legacy = { clientId: 'legacy', raceId: 'wave', kind: 'crossing', payload: { bib: 101 } };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox', 1);
      request.onupgradeneeded = () => {
        const writes = request.result.createObjectStore('writes', { keyPath: 'sequence', autoIncrement: true });
        writes.createIndex('by-client-id', 'clientId', { unique: true });
        writes.add(legacy);
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture({
      clientId: 'first-capture', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1 },
    });
    const writes = await outbox.pending();
    outbox.close();
    return writes;
  });

  expect(pending[0]).toEqual({
    sequence: 1, clientId: 'legacy', raceId: 'wave', kind: 'crossing', payload: { bib: 101 },
  });
  expect(pending[1]).toMatchObject({ sequence: 2, clientId: 'first-capture', payload: { deviceSeq: 1 } });
});

test('a capture without a device or an original manual version is refused', async ({ page }) => {
  const capture = {
    clientId: 'original', raceId: 'wave', kind: 'crossing' as const,
    payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const, bib: 101 },
  };
  const results = await page.evaluate(async (write) => {
    const outbox = await window.openTimingOutbox();
    const appendCapture = outbox.appendCapture as (candidate: {
      clientId: string;
      raceId: string;
      kind: 'crossing';
      payload: { deviceId: string; source: string; version: number; bib: number };
    }) => Promise<void>;
    const refuse = async (candidate: Parameters<typeof appendCapture>[0]) => {
      try {
        await appendCapture(candidate);
        return 'accepted';
      } catch (error) {
        return error instanceof TypeError ? error.message : 'other';
      }
    };
    const blankDevice = await refuse({
      ...write, clientId: 'blank-device', payload: { ...write.payload, deviceId: '   ' },
    });
    const imported = await refuse({
      ...write, clientId: 'imported', payload: { ...write.payload, source: 'chip' },
    });
    const correction = await refuse({
      ...write, clientId: 'correction', payload: { ...write.payload, version: 2 },
    });
    const blankClient = await refuse({ ...write, clientId: '   ' });
    const blankRace = await refuse({ ...write, clientId: 'blank-race', raceId: ' ' });
    await outbox.appendCapture(write);
    const pending = await outbox.pending();
    outbox.close();
    return { blankDevice, imported, correction, blankClient, blankRace, pending };
  }, capture);

  expect(results.blankDevice).toBe('A timing capture needs a device ID and must be an original manual crossing');
  expect(results.imported).toBe('A timing capture needs a device ID and must be an original manual crossing');
  expect(results.correction).toBe('A timing capture needs a device ID and must be an original manual crossing');
  expect(results.blankClient).toBe('An outbox write needs a client ID and a race ID');
  expect(results.blankRace).toBe('An outbox write needs a client ID and a race ID');
  expect(results.pending).toHaveLength(1);
  expect(results.pending[0].clientId).toBe('original');
  expect(results.pending[0].payload).toEqual({
    deviceId: 'phone', source: 'manual', version: 1, bib: 101, deviceSeq: 1,
  });
});

test('a second save keeps the first device sequence and payload @smoke', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const payload: { deviceId: string; source: 'manual'; version: 1; bib: number } = {
      deviceId: 'phone', source: 'manual', version: 1, bib: 101,
    };
    const original = {
      clientId: 'original', raceId: 'wave', kind: 'crossing' as const, payload,
    };
    const saving = outbox.appendCapture(original);
    original.payload.bib = 999;
    await saving;
    await outbox.appendCapture({
      ...original, payload: { ...original.payload, bib: 5 },
    });
    const queuedFirst = {
      clientId: 'queued-first', raceId: 'wave', kind: 'crossing' as const,
      payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const, bib: 7 },
    };
    await outbox.append(queuedFirst);
    await outbox.appendCapture(queuedFirst);
    await outbox.appendCapture({
      clientId: 'next', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, bib: 8 },
    });
    const pending = await outbox.pending();
    outbox.close();
    return {
      callerBib: original.payload.bib,
      callerHasSequence: Object.hasOwn(original.payload, 'deviceSeq'),
      pending,
    };
  });

  expect(results.callerBib).toBe(999);
  expect(results.callerHasSequence).toBe(false);
  expect(results.pending.map(({ clientId, payload }) => [clientId, payload.bib, payload.deviceSeq])).toEqual([
    ['original', 101, 1],
    ['queued-first', 7, undefined],
    ['next', 8, 2],
  ]);
});

test('acknowledged captures keep their sequence so the next original continues it @smoke', async ({ page }) => {
  const capture = {
    clientId: 'original', raceId: 'wave', kind: 'crossing' as const,
    payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const, bib: 101 },
  };
  const beforeReload = await page.evaluate(async (write) => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture(write);
    await outbox.appendCapture({ ...write, clientId: 'second', payload: { ...write.payload, bib: 102 } });
    await outbox.removeAcknowledged(write.clientId);
    await outbox.removeAcknowledged('second');
    await outbox.appendCapture(write);
    await outbox.appendCapture({ ...write, clientId: 'third', payload: { ...write.payload, bib: 103 } });
    const pending = await outbox.pending();
    outbox.close();
    return pending;
  }, capture);

  await page.reload();
  await page.waitForFunction(() => typeof window.openTimingOutbox === 'function');
  const afterReload = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const pending = await outbox.pending();
    outbox.close();
    return pending;
  });

  expect(beforeReload.map(({ clientId, payload }) => [clientId, payload.bib, payload.deviceSeq])).toEqual([
    ['third', 103, 3],
  ]);
  expect(afterReload).toEqual(beforeReload);
});

test('a capture past the safe sequence limit is aborted and leaves the queue unchanged', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture({
      clientId: 'kept', raceId: 'other-wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, bib: 1 },
    });
    outbox.close();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction('captures', 'readwrite');
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
        transaction.objectStore('captures').add({
          clientId: 'full', raceId: 'wave', deviceId: 'phone', sequence: Number.MAX_SAFE_INTEGER,
        });
      };
    });
    const reopened = await window.openTimingOutbox();
    const aborted = await reopened.appendCapture({
      clientId: 'overflow', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, bib: 2 },
    }).then(() => 'accepted', (error: DOMException) => error.name);
    await reopened.appendCapture({
      clientId: 'other-device', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'other-phone', source: 'manual', version: 1, bib: 3 },
    });
    const pending = await reopened.pending();
    reopened.close();
    return { aborted, pending };
  });

  expect(results.aborted).toBe('AbortError');
  expect(results.pending.map(({ clientId, payload }) => [clientId, payload.deviceSeq, payload.bib])).toEqual([
    ['kept', 1, 1],
    ['other-device', 1, 3],
  ]);
});

test('the first capture after an acknowledged finish queues one resume before the crossing @smoke', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const report = { raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end' };
    await outbox.appendDeviceFinishReport(report);
    await outbox.removeAcknowledged('end');
    outbox.close();

    const reopened = await window.openTimingOutbox();
    const ended = await reopened.deviceFinish('wave', 'phone');
    const capture = {
      raceId: 'wave', clientId: 'crossing', kind: 'crossing' as const,
      payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const,
        operatorId: 'timer', capturedAtMs: 2_000 },
    };
    const resume = { clientId: 'resume', enteredBy: 'timer', capturedAtMs: 2_000 };
    await reopened.appendCapture(capture, resume);
    await reopened.appendCapture(capture, resume);
    await reopened.appendCapture({ ...capture, clientId: 'next' }, { ...resume, clientId: 'unused-resume' });
    const pending = await reopened.pending();
    const finish = await reopened.deviceFinish('wave', 'phone');
    reopened.close();
    return { ended, pending, finish };
  });

  expect(result.ended).toMatchObject({ clientId: 'end', crossingCount: 0 });
  expect(result.pending.map(({ clientId }) => clientId)).toEqual(['resume', 'crossing', 'next']);
  expect(result.pending[0].payload).toEqual({
    deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 2_000, source: 'device', kind: 'resume',
  });
  expect(result.pending[1].payload.deviceSeq).toBe(1);
  expect(result.pending[2].payload.deviceSeq).toBe(2);
  expect(result.finish).toBeUndefined();
});

test('an explicit resume clears only its wave and device and queues once across tabs @smoke', async ({ page }) => {
  const pending = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const secondConnection = await window.openTimingOutbox();
    const report = { raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end' };
    await outbox.appendDeviceFinishReport(report);
    await outbox.appendDeviceFinishReport({ ...report, deviceId: 'other-phone', clientId: 'other-end' });
    const resume = { ...report, clientId: 'resume', capturedAtMs: 2_000 };
    await Promise.all([
      outbox.appendDeviceResume(resume),
      secondConnection.appendDeviceResume({ ...resume, clientId: 'duplicate-resume' }),
    ]);
    const writes = await outbox.pending();
    const otherFinish = await outbox.deviceFinish('wave', 'other-phone');
    outbox.close();
    secondConnection.close();
    return { writes, otherFinish };
  });

  expect(pending.writes.map(({ clientId }) => clientId)).toEqual(['end', 'other-end', 'resume']);
  expect(pending.otherFinish).toMatchObject({ clientId: 'other-end' });
});

test('an upgrade from version two keeps a pending finish and its capture', async ({ page }) => {
  const upgraded = await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox', 2);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const writes = request.result.createObjectStore('writes', { keyPath: 'sequence', autoIncrement: true });
        writes.createIndex('by-client-id', 'clientId', { unique: true });
        writes.add({ clientId: 'end', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'end', source: 'device', crossingCount: 1, lastSeq: 1 } });
        const captures = request.result.createObjectStore('captures', { keyPath: 'clientId' });
        captures.createIndex('by-wave-device-sequence', ['raceId', 'deviceId', 'sequence'], { unique: true });
        captures.add({ clientId: 'first', raceId: 'wave', deviceId: 'phone', sequence: 1 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const outbox = await window.openTimingOutbox();
    const finish = await outbox.deviceFinish('wave', 'phone');
    await outbox.appendCapture({
      clientId: 'second', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 2_000 },
    }, { clientId: 'resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    const pending = await outbox.pending();
    outbox.close();
    return { finish, pending };
  });

  expect(upgraded.finish).toMatchObject({ clientId: 'end', crossingCount: 1 });
  expect(upgraded.pending.map(({ clientId }) => clientId)).toEqual(['end', 'resume', 'second']);
  expect(upgraded.pending[2].payload.deviceSeq).toBe(2);
});

test('a repeated finish after acknowledgment keeps the stored count and stays out of the queue', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture({
      clientId: 'crossing', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 500 },
    });
    const report = { raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end' };
    await outbox.appendDeviceFinishReport(report);
    const stored = await outbox.deviceFinish('wave', 'phone');
    await outbox.removeAcknowledged('crossing');
    await outbox.removeAcknowledged('end');
    await outbox.appendDeviceFinishReport({ ...report, capturedAtMs: 9_000 });
    const pending = await outbox.pending();
    const finish = await outbox.deviceFinish('wave', 'phone');
    outbox.close();
    return { stored, pending, finish };
  });

  expect(result.stored).toEqual({ raceId: 'wave', deviceId: 'phone', clientId: 'end', crossingCount: 1 });
  expect(result.pending).toEqual([]);
  expect(result.finish).toEqual(result.stored);
});

test('a resume is queued only for the wave and device that is still finished', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const capture = {
      raceId: 'wave', clientId: 'open-crossing', kind: 'crossing' as const,
      payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const,
        operatorId: 'timer', capturedAtMs: 2_000 },
    };
    await outbox.appendCapture(capture, { clientId: 'unused-resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    await outbox.appendDeviceResume({
      raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 3_000, clientId: 'unused-explicit',
    });
    await outbox.appendDeviceFinishReport({
      raceId: 'other-wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'other-end',
    });
    await outbox.appendCapture({
      ...capture, raceId: 'other-wave', clientId: 'other-crossing',
    }, { clientId: 'other-resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    const pending = await outbox.pending();
    const openFinish = await outbox.deviceFinish('wave', 'phone');
    const otherFinish = await outbox.deviceFinish('other-wave', 'phone');
    outbox.close();
    return { pending, openFinish, otherFinish };
  });

  expect(result.pending.map(({ clientId }) => clientId)).toEqual([
    'open-crossing', 'other-end', 'other-resume', 'other-crossing',
  ]);
  expect(result.pending[0].payload).not.toHaveProperty('kind', 'resume');
  expect(result.pending[2].payload).toEqual({
    deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 2_000, source: 'device', kind: 'resume',
  });
  expect(result.pending[2].raceId).toBe('other-wave');
  expect(result.pending[3].payload.deviceSeq).toBe(1);
  expect(result.openFinish).toBeUndefined();
  expect(result.otherFinish).toBeUndefined();
});

test('a resume that does not match its capture is refused and the finish stays', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const report = { raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end' };
    await outbox.appendDeviceFinishReport(report);
    const capture = {
      raceId: 'wave', clientId: 'crossing', kind: 'crossing' as const,
      payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const,
        operatorId: 'timer', capturedAtMs: 2_000 },
    };
    const refuseCapture = async (resume: { clientId: string; enteredBy: string; capturedAtMs: number }) => {
      try {
        await outbox.appendCapture({ ...capture, clientId: `bad-${resume.clientId}` }, resume);
        return 'accepted';
      } catch (error) {
        return error instanceof TypeError ? error.message : 'other';
      }
    };
    const otherOperator = await refuseCapture({ clientId: 'other-operator', enteredBy: 'judge', capturedAtMs: 2_000 });
    const otherTime = await refuseCapture({ clientId: 'other-time', enteredBy: 'timer', capturedAtMs: 3_000 });
    const blankOperator = await refuseCapture({ clientId: 'blank-operator', enteredBy: ' ', capturedAtMs: 2_000 });
    const blankResume = await outbox.appendDeviceResume({ ...report, clientId: 'blank-resume', enteredBy: '' })
      .then(() => 'accepted', (error: unknown) => (error instanceof TypeError ? error.message : 'other'));
    const pending = await outbox.pending();
    const finish = await outbox.deviceFinish('wave', 'phone');
    outbox.close();
    return { otherOperator, otherTime, blankOperator, blankResume, pending, finish };
  });

  const mismatch = 'A capture and its resume must use the same operator and capture time';
  const refused = 'A device resume report needs a device ID, an operator ID and an epoch time in milliseconds';
  expect(result.otherOperator).toBe(mismatch);
  expect(result.otherTime).toBe(mismatch);
  expect(result.blankOperator).toBe(refused);
  expect(result.blankResume).toBe(refused);
  expect(result.pending.map(({ clientId }) => clientId)).toEqual(['end']);
  expect(result.finish).toMatchObject({ clientId: 'end', crossingCount: 0 });
});

test('an upgrade from version two drops a finish a pending resume already cleared', async ({ page }) => {
  const upgraded = await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox', 2);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const writes = request.result.createObjectStore('writes', { keyPath: 'sequence', autoIncrement: true });
        writes.createIndex('by-client-id', 'clientId', { unique: true });
        writes.add({
          clientId: 'end', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'end', source: 'device', crossingCount: 1, lastSeq: 1 },
        });
        writes.add({
          clientId: 'old-resume', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'resume', source: 'device', enteredBy: 'timer', capturedAtMs: 1_500 },
        });
        writes.add({
          clientId: 'other-end', raceId: 'other-wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'end', source: 'device', crossingCount: 0, lastSeq: 0 },
        });
        const captures = request.result.createObjectStore('captures', { keyPath: 'clientId' });
        captures.createIndex('by-wave-device-sequence', ['raceId', 'deviceId', 'sequence'], { unique: true });
        captures.add({ clientId: 'first', raceId: 'wave', deviceId: 'phone', sequence: 1 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const outbox = await window.openTimingOutbox();
    const cleared = await outbox.deviceFinish('wave', 'phone');
    const other = await outbox.deviceFinish('other-wave', 'phone');
    await outbox.appendCapture({
      clientId: 'second', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 2_000 },
    }, { clientId: 'new-resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    const pending = await outbox.pending();
    outbox.close();
    return { cleared, other, pending };
  });

  expect(upgraded.cleared).toBeUndefined();
  expect(upgraded.other).toMatchObject({ clientId: 'other-end', crossingCount: 0 });
  expect(upgraded.pending.map(({ clientId }) => clientId)).toEqual(['end', 'old-resume', 'other-end', 'second']);
  expect(upgraded.pending[3].payload.deviceSeq).toBe(2);
});

test('an upgrade from version one keeps a pending finish and starts capture sequences', async ({ page }) => {
  const upgraded = await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox', 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const writes = request.result.createObjectStore('writes', { keyPath: 'sequence', autoIncrement: true });
        writes.createIndex('by-client-id', 'clientId', { unique: true });
        writes.add({
          clientId: 'end', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'end', source: 'device', crossingCount: 4, lastSeq: 4 },
        });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const outbox = await window.openTimingOutbox();
    const finish = await outbox.deviceFinish('wave', 'phone');
    await outbox.appendCapture({
      clientId: 'first', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 2_000 },
    }, { clientId: 'resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    const pending = await outbox.pending();
    const after = await outbox.deviceFinish('wave', 'phone');
    outbox.close();
    return { finish, pending, after };
  });

  expect(upgraded.finish).toMatchObject({ clientId: 'end', crossingCount: 4 });
  expect(upgraded.pending.map(({ clientId }) => clientId)).toEqual(['end', 'resume', 'first']);
  expect(upgraded.pending[2].payload.deviceSeq).toBe(1);
  expect(upgraded.after).toBeUndefined();
});

test('a retried capture leaves the stored finish for the next new crossing to resume', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const capture = {
      clientId: 'crossing', raceId: 'wave', kind: 'crossing' as const,
      payload: { deviceId: 'phone', source: 'manual' as const, version: 1 as const,
        operatorId: 'timer', capturedAtMs: 500 },
    };
    await outbox.appendCapture(capture);
    await outbox.removeAcknowledged('crossing');
    await outbox.appendDeviceFinishReport({
      raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end',
    });
    await outbox.appendCapture(capture, { clientId: 'ignored-resume', enteredBy: 'timer', capturedAtMs: 500 });
    const afterRetry = {
      pending: await outbox.pending(),
      finish: await outbox.deviceFinish('wave', 'phone'),
    };
    await outbox.appendCapture({
      ...capture, clientId: 'next',
      payload: { ...capture.payload, capturedAtMs: 2_000 },
    }, { clientId: 'resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    const pending = await outbox.pending();
    const finish = await outbox.deviceFinish('wave', 'phone');
    outbox.close();
    return { afterRetry, pending, finish };
  });

  expect(result.afterRetry.pending.map(({ clientId }) => clientId)).toEqual(['end']);
  expect(result.afterRetry.finish).toEqual({
    raceId: 'wave', deviceId: 'phone', clientId: 'end', crossingCount: 1,
  });
  expect(result.pending.map(({ clientId }) => clientId)).toEqual(['end', 'resume', 'next']);
  expect(result.pending[1].payload).toEqual({
    deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 2_000, source: 'device', kind: 'resume',
  });
  expect(result.pending[2].payload.deviceSeq).toBe(2);
  expect(result.finish).toBeUndefined();
});

test('an explicit resume clears that finish so the next capture queues only the crossing', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    const report = { raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end' };
    await outbox.appendDeviceFinishReport(report);
    await outbox.appendDeviceFinishReport({ ...report, deviceId: 'other-phone', clientId: 'other-end' });
    await outbox.appendDeviceResume({ ...report, clientId: 'resume', capturedAtMs: 2_000 });
    const afterResume = {
      phone: await outbox.deviceFinish('wave', 'phone'),
      other: await outbox.deviceFinish('wave', 'other-phone'),
    };
    await outbox.appendDeviceResume({ ...report, clientId: 'second-resume', capturedAtMs: 2_500 });
    await outbox.appendCapture({
      raceId: 'wave', clientId: 'crossing', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 3_000 },
    }, { clientId: 'capture-resume', enteredBy: 'timer', capturedAtMs: 3_000 });
    const pending = await outbox.pending();
    const phone = await outbox.deviceFinish('wave', 'phone');
    const other = await outbox.deviceFinish('wave', 'other-phone');
    outbox.close();
    return { afterResume, pending, phone, other };
  });

  expect(result.afterResume.phone).toBeUndefined();
  expect(result.afterResume.other).toEqual({
    raceId: 'wave', deviceId: 'other-phone', clientId: 'other-end', crossingCount: 0,
  });
  expect(result.pending.map(({ clientId }) => clientId)).toEqual(['end', 'other-end', 'resume', 'crossing']);
  expect(result.pending[2].payload).toEqual({
    deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 2_000, source: 'device', kind: 'resume',
  });
  expect(result.pending[3].payload).not.toHaveProperty('kind', 'resume');
  expect(result.pending[3].payload.deviceSeq).toBe(1);
  expect(result.phone).toBeUndefined();
  expect(result.other).toEqual(result.afterResume.other);
});

test('a new finish after an acknowledged one replaces the stored count @smoke', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = await window.openTimingOutbox();
    await outbox.appendCapture({
      clientId: 'first', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 500 },
    });
    const firstFinish = {
      raceId: 'wave', deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 1_000, clientId: 'end',
    };
    await outbox.appendDeviceFinishReport(firstFinish);
    await outbox.removeAcknowledged('first');
    await outbox.removeAcknowledged('end');
    await outbox.appendCapture({
      clientId: 'second', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 2_000 },
    }, { clientId: 'resume', enteredBy: 'timer', capturedAtMs: 2_000 });
    await outbox.appendDeviceFinishReport({ ...firstFinish, clientId: 'end-again', capturedAtMs: 3_000 });
    const stored = await outbox.deviceFinish('wave', 'phone');
    const pending = await outbox.pending();
    await outbox.removeAcknowledged('end-again');
    await outbox.appendDeviceFinishReport({ ...firstFinish, clientId: 'end-again', capturedAtMs: 9_000 });
    const afterRetry = {
      pending: await outbox.pending(),
      finish: await outbox.deviceFinish('wave', 'phone'),
    };
    outbox.close();
    return { stored, pending, afterRetry };
  });

  expect(result.stored).toEqual({
    raceId: 'wave', deviceId: 'phone', clientId: 'end-again', crossingCount: 2,
  });
  expect(result.pending.map(({ clientId }) => clientId)).toEqual(['resume', 'second', 'end-again']);
  expect(result.pending[2].payload).toMatchObject({
    kind: 'end', crossingCount: 2, lastSeq: 2, capturedAtMs: 3_000,
  });
  expect(result.afterRetry.pending.map(({ clientId }) => clientId)).toEqual(['resume', 'second']);
  expect(result.afterRetry.finish).toEqual(result.stored);
});

test('an upgrade keeps the latest pending end and ignores rows that are not a device finish', async ({ page }) => {
  const upgraded = await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox', 2);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const writes = request.result.createObjectStore('writes', { keyPath: 'sequence', autoIncrement: true });
        writes.createIndex('by-client-id', 'clientId', { unique: true });
        writes.add({
          clientId: 'noise-crossing', raceId: 'wave', kind: 'crossing', payload: { bib: 1 },
        });
        writes.add({
          clientId: 'bad-count', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'bad', kind: 'end', source: 'device', crossingCount: '1', lastSeq: 1 },
        });
        writes.add({
          clientId: 'clipboard-end', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'clipboard', kind: 'end', source: 'device', crossingCount: 1, lastSeq: 1 },
        });
        writes.add({
          clientId: 'clipboard-resume', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'clipboard', kind: 'resume', source: 'device', enteredBy: 'timer', capturedAtMs: 1_500 },
        });
        writes.add({
          clientId: 'phone-resume', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'resume', source: 'device', enteredBy: 'timer', capturedAtMs: 1_600 },
        });
        writes.add({
          clientId: 'phone-end', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'end', source: 'device', crossingCount: 5, lastSeq: 4 },
        });
        writes.add({
          clientId: 'paper-end', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 'phone', kind: 'end', source: 'paper', crossingCount: 9, lastSeq: 4 },
        });
        writes.add({
          clientId: 'missing-device', raceId: 'wave', kind: 'device_wave_event',
          payload: { deviceId: 4, kind: 'end', source: 'device', crossingCount: 1, lastSeq: 1 },
        });
        const captures = request.result.createObjectStore('captures', { keyPath: 'clientId' });
        captures.createIndex('by-wave-device-sequence', ['raceId', 'deviceId', 'sequence'], { unique: true });
        captures.add({ clientId: 'earlier', raceId: 'wave', deviceId: 'phone', sequence: 4 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const outbox = await window.openTimingOutbox();
    const phone = await outbox.deviceFinish('wave', 'phone');
    const clipboard = await outbox.deviceFinish('wave', 'clipboard');
    const bad = await outbox.deviceFinish('wave', 'bad');
    await outbox.appendCapture({
      clientId: 'next', raceId: 'wave', kind: 'crossing',
      payload: { deviceId: 'phone', source: 'manual', version: 1, operatorId: 'timer', capturedAtMs: 3_000 },
    }, { clientId: 'resume', enteredBy: 'timer', capturedAtMs: 3_000 });
    const pending = await outbox.pending();
    const after = await outbox.deviceFinish('wave', 'phone');
    outbox.close();
    return { phone, clipboard, bad, pending, after };
  });

  expect(upgraded.phone).toEqual({
    raceId: 'wave', deviceId: 'phone', clientId: 'phone-end', crossingCount: 5,
  });
  expect(upgraded.clipboard).toBeUndefined();
  expect(upgraded.bad).toBeUndefined();
  expect(upgraded.pending.map(({ clientId }) => clientId)).toEqual([
    'noise-crossing', 'bad-count', 'clipboard-end', 'clipboard-resume',
    'phone-resume', 'phone-end', 'paper-end', 'missing-device', 'resume', 'next',
  ]);
  expect(upgraded.pending[8].payload).toEqual({
    deviceId: 'phone', enteredBy: 'timer', capturedAtMs: 3_000, source: 'device', kind: 'resume',
  });
  expect(upgraded.pending[9].payload.deviceSeq).toBe(5);
  expect(upgraded.after).toBeUndefined();
});

test('an acknowledged unknown crossing can be marked once without changing the device count @smoke', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const scope = { raceId: 'sprint-wave', deviceId: 'phone-a', operatorId: 'timer-a' };
    const first = await window.openTimingOutbox();
    await first.appendCapture({
      clientId: 'mark-1', kind: 'crossing', raceId: scope.raceId,
      payload: {
        crossingId: 'mark-1', deviceId: scope.deviceId, operatorId: scope.operatorId, source: 'manual',
        version: 1, bib: null, crossedAtMs: 1100, capturedAtMs: 1100, clockOffsetMs: 25,
      },
    });
    await first.removeAcknowledged('mark-1');
    first.close();

    const outbox = await window.openTimingOutbox();
    const otherTab = await window.openTimingOutbox();
    try {
      const other = { ...scope, operatorId: 'timer-b' };
      const foreign = await otherTab.ownUnknownCaptures(other);
      const unauthorized = await otherTab.markUnresolvedSprint(other, 'mark-1', 'wrong-owner', 1200);
      await Promise.all([
        outbox.markUnresolvedSprint(scope, 'mark-1', 'revision-1', 1200),
        otherTab.markUnresolvedSprint(scope, 'mark-1', 'revision-2', 1200),
      ]);
      await outbox.appendDeviceFinishReport({
        ...scope, clientId: 'finish', enteredBy: scope.operatorId, capturedAtMs: 1300,
      });
      return { foreign, unauthorized, captures: await outbox.ownUnknownCaptures(scope), writes: await outbox.pending() };
    } finally {
      outbox.close();
      otherTab.close();
    }
  });
  expect(result.foreign).toEqual([]);
  expect(result.unauthorized).toBe(false);
  expect(result.captures).toMatchObject([{ clientId: 'mark-1', resolved: true }]);
  expect(result.writes).toMatchObject([
    { kind: 'crossing', payload: {
      crossingId: 'mark-1', version: 2, bib: null, unresolvedSprint: true,
      crossedAtMs: 1100, clockOffsetMs: 25, capturedAtMs: 1200,
    } },
    { kind: 'device_wave_event', payload: { crossingCount: 1, lastSeq: 1 } },
  ]);
  expect(result.writes[0].payload).not.toHaveProperty('deviceSeq');
});

test('an upgrade from version three keeps its finish and marks pending unknown crossings @smoke', async ({ page }) => {
  const upgraded = await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox', 3);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const writes = request.result.createObjectStore('writes', { keyPath: 'sequence', autoIncrement: true });
        writes.createIndex('by-client-id', 'clientId', { unique: true });
        const unknown = { deviceId: 'phone', operatorId: 'timer', source: 'manual', version: 1, deviceSeq: 1,
          bib: null, crossingId: 'unknown', crossedAtMs: 1_100, capturedAtMs: 1_100, clockOffsetMs: 5 };
        writes.add({ clientId: 'unknown', raceId: 'wave', kind: 'crossing', payload: unknown });
        writes.add({ clientId: 'known', raceId: 'wave', kind: 'crossing',
          payload: { ...unknown, crossingId: 'known', bib: '12', deviceSeq: 2 } });
        const captures = request.result.createObjectStore('captures', { keyPath: 'clientId' });
        captures.createIndex('by-wave-device-sequence', ['raceId', 'deviceId', 'sequence'], { unique: true });
        captures.add({ clientId: 'unknown', raceId: 'wave', deviceId: 'phone', sequence: 1 });
        captures.add({ clientId: 'known', raceId: 'wave', deviceId: 'phone', sequence: 2 });
        const finishes = request.result.createObjectStore('device-finishes', { keyPath: ['raceId', 'deviceId'] });
        finishes.add({ raceId: 'other-wave', deviceId: 'phone', clientId: 'end', crossingCount: 4 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const scope = { raceId: 'wave', deviceId: 'phone', operatorId: 'timer' };
    const outbox = await window.openTimingOutbox();
    try {
      const finish = await outbox.deviceFinish('other-wave', 'phone');
      const before = await outbox.ownUnknownCaptures(scope);
      const knownMarked = await outbox.markUnresolvedSprint(scope, 'known', 'known-revision', 1_200);
      const marked = await outbox.markUnresolvedSprint(scope, 'unknown', 'revision', 1_200);
      return { finish, before, knownMarked, marked, pending: await outbox.pending() };
    } finally {
      outbox.close();
    }
  });

  expect(upgraded.finish).toMatchObject({ clientId: 'end', crossingCount: 4 });
  expect(upgraded.before).toEqual([{
    clientId: 'unknown', sequence: 1, crossingId: 'unknown', operatorId: 'timer',
    crossedAtMs: 1_100, clockOffsetMs: 5, resolved: false, refused: false,
  }]);
  expect(upgraded.knownMarked).toBe(false);
  expect(upgraded.marked).toBe(true);
  expect(upgraded.pending.map(({ clientId }) => clientId)).toEqual(['unknown', 'known', 'revision']);
  expect(upgraded.pending[2].payload).toMatchObject({
    crossingId: 'unknown', version: 2, unresolvedSprint: true, crossedAtMs: 1_100, capturedAtMs: 1_200,
  });
});

test('an unresolved sprint mark is refused for another wave, device, a known bib or bad input', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const scope = { raceId: 'wave', deviceId: 'phone', operatorId: 'timer' };
    const outbox = await window.openTimingOutbox();
    const base = { deviceId: 'phone', operatorId: 'timer', source: 'manual' as const, version: 1 as const,
      crossedAtMs: 1_100, capturedAtMs: 1_100, clockOffsetMs: 0 };
    try {
      await outbox.appendCapture({ clientId: 'unknown', raceId: 'wave', kind: 'crossing',
        payload: { ...base, bib: null, crossingId: 'unknown' } });
      await outbox.appendCapture({ clientId: 'known', raceId: 'wave', kind: 'crossing',
        payload: { ...base, bib: '7', crossingId: 'known' } });
      const refusals = {
        otherWave: await outbox.markUnresolvedSprint({ ...scope, raceId: 'other' }, 'unknown', 'r1', 1_200),
        otherDevice: await outbox.markUnresolvedSprint({ ...scope, deviceId: 'tablet' }, 'unknown', 'r2', 1_200),
        knownBib: await outbox.markUnresolvedSprint(scope, 'known', 'r3', 1_200),
        missing: await outbox.markUnresolvedSprint(scope, 'nothing', 'r4', 1_200),
      };
      const errors: string[] = [];
      for (const [revisionId, capturedAtMs] of [[' ', 1_200], ['r5', -1], ['r6', 1.5]] as const) {
        try {
          await outbox.markUnresolvedSprint(scope, 'unknown', revisionId, capturedAtMs);
        } catch (error) {
          errors.push((error as Error).name);
        }
      }
      return {
        refusals, errors,
        captures: await outbox.ownUnknownCaptures(scope),
        otherDevice: await outbox.ownUnknownCaptures({ ...scope, deviceId: 'tablet' }),
        pending: (await outbox.pending()).map(({ clientId }) => clientId),
      };
    } finally {
      outbox.close();
    }
  });

  expect(result.refusals).toEqual({ otherWave: false, otherDevice: false, knownBib: false, missing: false });
  expect(result.errors).toEqual(['TypeError', 'TypeError', 'TypeError']);
  expect(result.captures).toMatchObject([{ clientId: 'unknown', resolved: false }]);
  expect(result.otherDevice).toEqual([]);
  expect(result.pending).toEqual(['unknown', 'known']);
});

test('a refused sprint correction drops only its own queued revision @smoke', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const scope = { raceId: 'sprint-wave', deviceId: 'phone-a', operatorId: 'timer-a' };
    const outbox = await window.openTimingOutbox();
    try {
      await outbox.appendCapture({
        clientId: 'mark-1', kind: 'crossing', raceId: scope.raceId,
        payload: {
          crossingId: 'mark-1', deviceId: scope.deviceId, operatorId: scope.operatorId, source: 'manual',
          version: 1, bib: null, crossedAtMs: 1100, capturedAtMs: 1100, clockOffsetMs: 25,
        },
      });
      await outbox.removeAcknowledged('mark-1');
      const marked = await outbox.markUnresolvedSprint(scope, 'mark-1', 'revision-1', 1200);
      const queued = (await outbox.pending()).find((write) => write.clientId === 'revision-1');
      if (!queued) return { marked, missing: true };
      await outbox.recordRefusedSprint(queued);
      const refused = await outbox.ownUnknownCaptures(scope);
      let secondError = '';
      try {
        await outbox.recordRefusedSprint(queued);
      } catch (error) {
        secondError = (error as Error).name;
      }
      return {
        marked,
        missing: false,
        captureId: queued.payload.captureId,
        refused,
        secondError,
        pending: (await outbox.pending()).map(({ clientId }) => clientId),
      };
    } finally {
      outbox.close();
    }
  });

  expect(result.marked).toBe(true);
  expect(result.missing).toBe(false);
  expect(result.captureId).toBe('mark-1');
  expect(result.secondError).toBe('');
  expect(result.refused).toMatchObject([{
    clientId: 'mark-1', sequence: 1, resolved: false, refused: true,
  }]);
  expect(result.pending).toEqual([]);
});

test('an acknowledged sprint retry does not refuse the capture, and a mismatched revision stays queued', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const scope = { raceId: 'sprint-wave', deviceId: 'phone-a', operatorId: 'timer-a' };
    const outbox = await window.openTimingOutbox();
    try {
      await outbox.appendCapture({
        clientId: 'mark-1', kind: 'crossing', raceId: scope.raceId,
        payload: {
          crossingId: 'mark-1', deviceId: scope.deviceId, operatorId: scope.operatorId, source: 'manual',
          version: 1, bib: null, crossedAtMs: 1100, capturedAtMs: 1100, clockOffsetMs: 25,
        },
      });
      await outbox.removeAcknowledged('mark-1');
      await outbox.markUnresolvedSprint(scope, 'mark-1', 'revision-1', 1200);
      const revision = (await outbox.pending()).find((write) => write.clientId === 'revision-1');
      if (!revision) return { missing: true };
      await outbox.removeAcknowledged('revision-1');
      let acknowledgedError = '';
      try {
        await outbox.recordRefusedSprint(revision);
      } catch (error) {
        acknowledgedError = (error as Error).name;
      }
      const afterAck = await outbox.ownUnknownCaptures(scope);
      await outbox.append({
        clientId: 'other-write', raceId: scope.raceId, kind: 'crossing',
        payload: { ...revision.payload, captureId: 'mark-1' },
      });
      let mismatchError = '';
      try {
        await outbox.recordRefusedSprint({ ...revision, clientId: 'other-write' });
      } catch (error) {
        mismatchError = (error as Error).name;
      }
      return {
        missing: false,
        acknowledgedError,
        afterAck,
        mismatchError,
        afterMismatch: await outbox.ownUnknownCaptures(scope),
        pending: (await outbox.pending()).map(({ clientId }) => clientId),
      };
    } finally {
      outbox.close();
    }
  });

  expect(result.missing).toBe(false);
  expect(result.acknowledgedError).toBe('');
  expect(result.afterAck).toMatchObject([{ clientId: 'mark-1', resolved: true, refused: false }]);
  expect(result.mismatchError).toBe('AbortError');
  expect(result.afterMismatch).toMatchObject([{ clientId: 'mark-1', resolved: true, refused: false }]);
  expect(result.pending).toEqual(['other-write']);
});
