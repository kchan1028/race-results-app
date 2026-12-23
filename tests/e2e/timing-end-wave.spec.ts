// @covers src/app/time/end-wave-control.tsx
// @covers src/app/time/end-wave-control.module.css
// @covers src/app/time/timing-console.tsx
// @covers src/app/time/capture-form.tsx
// @covers src/client/outbox/index.ts
// @covers src/client/aborted.ts
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

const operatorId = 'fixture-timer';

async function openAssignedWave(page: Page, options?: { acknowledgeWrites?: boolean; waitUntilReady?: boolean }) {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript((id: string) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id, aud: 'authenticated' },
    }));
  }, operatorId);
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{
      race_id: 'fixture-wave', device_id: 'fixture-device', wave_name: 'Junior wave',
      event_name: 'Fixture Criterium', active_from_ms: 0, role: 'primary',
    }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  const writes: Record<string, unknown>[] = [];
  const acknowledgeWrites = options?.acknowledgeWrites !== false;
  await page.route(/\/rest\/v1\/(crossings|device_wave_events)\?/, (route: Route) => {
    writes.push(route.request().postDataJSON());
    if (!acknowledgeWrites) return route.abort('connectionreset');
    return route.fulfill({ status: 201 });
  });
  await page.goto('/time/fixture-wave');
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  if (options?.waitUntilReady !== false) {
    await expect(page.getByText('0 waiting to sync')).toBeVisible();
    await expect(end).toBeEnabled();
    // Ending the wave sits below the capture area, so a timer scrolls to it as these tests do.
    await end.scrollIntoViewIfNeeded();
  }
  return { writes, end };
}

async function holdRingAnimation(page: Page) {
  return page.getByRole('button', { name: 'Hold to end wave' }).evaluate((button) => (
    getComputedStyle(button, '::before').animationName
  ));
}

async function expectHoldDidNotEnd(page: Page, end: Locator) {
  const started = Date.now();
  await expect(end).toHaveAttribute('data-holding', 'false');
  await expect(end).toHaveText('Hold to end wave');
  await expect.poll(() => Date.now() - started, { timeout: 2_000 }).toBeGreaterThan(1_100);
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
}

test('a timer ends, resumes and reports a wave while recording remains available @smoke', async ({ page, context }) => {
  const { writes, end } = await openAssignedWave(page);
  await context.setOffline(true);
  const bib = page.getByLabel('Bib number');
  await bib.fill('101');
  await bib.press('Enter');
  await expect(page.getByText('Bib 101 saved on this device.')).toBeVisible();

  await end.click();
  await end.focus();
  await page.keyboard.down('Enter');
  await expect(end).toHaveAttribute('data-holding', 'true');
  await expect.poll(() => holdRingAnimation(page)).not.toBe('none');
  await page.keyboard.up('Enter');
  await expect(end).toHaveAttribute('data-holding', 'false');
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Wave ended. Recorded 1 crossing.')).toBeVisible();
  await bib.fill('103');
  await bib.press('Enter');
  await expect(page.getByText('Bib 103 saved on this device.')).toBeVisible();
  await expect(end).toBeVisible();

  await end.focus();
  await page.keyboard.down('Space');
  await expect(page.getByText('Wave ended. Recorded 2 crossings.')).toBeVisible();
  await page.keyboard.up('Space');
  await page.getByRole('button', { name: 'Reopen wave' }).click();
  await expect(end).toBeVisible();
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();
  expect(writes).toHaveLength(0);

  await context.setOffline(false);
  await expect.poll(() => writes.length).toBe(7);
  await expect(page.getByText('Device report synced.')).toBeVisible();
  expect(writes).toMatchObject([
    { bib: 101, device_seq: 1 },
    { kind: 'end', crossing_count: 1, last_seq: 1 },
    { kind: 'resume', source: 'device' },
    { bib: 103, device_seq: 2 },
    { kind: 'end', crossing_count: 2, last_seq: 2 },
    { kind: 'resume', source: 'device' },
    { kind: 'end', crossing_count: 2, last_seq: 2 },
  ]);
  expect(writes[2]).toMatchObject({
    entered_by: operatorId,
    captured_at_ms: writes[3].captured_at_ms,
  });
  expect(writes[3]).toMatchObject({
    operator_id: operatorId,
    captured_at_ms: expect.any(Number),
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the hold ring does not run when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { end } = await openAssignedWave(page);
  const box = await end.boundingBox();
  if (!box) throw new Error('End wave control has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(end).toHaveAttribute('data-holding', 'true');
  await expect(end).toHaveText('Keep holding…');
  expect(box.height).toBeGreaterThanOrEqual(56);
  await expect.poll(() => holdRingAnimation(page)).toBe('none');
  await page.mouse.up();
  await expect(end).toHaveText('Hold to end wave');
});

test('ending with no crossings stays on screen after reload once the report syncs @smoke', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  await end.dispatchEvent('click', { detail: 0 });
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report synced.')).toBeVisible();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    race_id: 'fixture-wave',
    device_id: 'fixture-device',
    entered_by: operatorId,
    source: 'device',
    kind: 'end',
    crossing_count: 0,
    last_seq: 0,
  });
  expect(writes[0].client_id).toEqual(expect.any(String));
  expect(writes[0].captured_at_ms).toEqual(expect.any(Number));

  await page.reload();
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report synced.')).toBeVisible();
  expect(writes).toHaveLength(1);

  const reopen = page.getByRole('button', { name: 'Reopen wave' });
  expect((await reopen.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  await reopen.click();
  await expect(end).toBeVisible();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({
    race_id: 'fixture-wave',
    device_id: 'fixture-device',
    entered_by: operatorId,
    source: 'device',
    kind: 'resume',
  });
  await expect(page.getByText('Device report synced.')).toHaveCount(0);
  await expect(page.getByText('Device report waiting to sync.')).toHaveCount(0);
});

test('a reload keeps a device report that is still waiting to sync', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page, { acknowledgeWrites: false });
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();
  await expect.poll(() => writes.length).toBeGreaterThan(0);
  expect(writes[0]).toMatchObject({ kind: 'end', crossing_count: 0, entered_by: operatorId });

  const attempts = writes.length;
  await page.reload();
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();
  expect(writes.length).toBeGreaterThanOrEqual(attempts);
  expect(writes.every((write) => write.kind === 'end' && write.entered_by === operatorId)).toBe(true);
  expect(new Set(writes.map((write) => write.client_id)).size).toBe(1);
});

test('a failed queue read tells the timer to reload', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      if (name !== 'race-results-timing-outbox') return nativeOpen(name, version);
      const request = { error: new DOMException('The timing database is unavailable', 'UnknownError') } as IDBOpenDBRequest;
      Object.defineProperty(request, 'onerror', {
        configurable: true,
        set(handler: ((this: IDBOpenDBRequest, event: Event) => void) | null) {
          queueMicrotask(() => handler?.call(request, new Event('error')));
        },
      });
      return request;
    };
  });
  await openAssignedWave(page, { waitUntilReady: false });
  const readError = page.getByRole('alert').filter({ hasText: 'Couldn’t read the device finish. Reload to try again.' });
  await expect(readError).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hold to end wave' })).toBeDisabled();
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
});

test('a failed device report stays unended and shows the queue error', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  await page.evaluate(() => {
    const nativeTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (storeNames, mode, options) {
      const transaction = nativeTransaction.call(this, storeNames, mode, options);
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      if (this.name === 'race-results-timing-outbox' && mode === 'readwrite' && names.includes('device-finishes')) {
        queueMicrotask(() => transaction.abort());
      }
      return transaction;
    };
  });

  await end.click({ delay: 1_050 });
  const writeError = page.getByRole('alert').filter({ hasText: 'Couldn’t confirm the device report. Check the queue before trying again.' });
  await expect(writeError).toBeVisible();
  await expect(end).toBeEnabled();
  await expect(end).toHaveText('Hold to end wave');
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

test('a right-click, a release outside the control, or a blur does not end the wave', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  const box = await end.boundingBox();
  if (!box) throw new Error('End wave control has no box');
  expect(box.height).toBeGreaterThanOrEqual(56);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ button: 'right' });
  await expect(end).toHaveAttribute('data-holding', 'false');
  await page.mouse.up({ button: 'right' });

  await page.mouse.down();
  await expect(end).toHaveAttribute('data-holding', 'true');
  await expect(end).toHaveText('Keep holding…');
  await expect(end).toHaveAccessibleName('Hold to end wave');
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expectHoldDidNotEnd(page, end);

  await end.focus();
  await page.keyboard.down('Enter');
  await expect(end).toHaveAttribute('data-holding', 'true');
  // The end control comes after the capture area, so moving back lands on its last enabled control.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.up('Enter');
  await expect(page.getByRole('button', { name: 'Unknown rider' })).toBeFocused();
  await expectHoldDidNotEnd(page, end);
  expect(writes).toHaveLength(0);
});

test('returning to the tab shows a report that was acknowledged while the tab was away', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page, { acknowledgeWrites: false });
  await end.dispatchEvent('click', { detail: 0 });
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();
  await expect.poll(() => writes.length).toBeGreaterThan(0);
  await page.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 300); }));

  await page.evaluate(async () => {
    const open = indexedDB.open('race-results-timing-outbox');
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('writes', 'readwrite');
      transaction.objectStore('writes').clear();
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  });
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Device report synced.')).toBeVisible();
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen wave' })).toBeEnabled();
});

test('a failed reopen stays ended and shows the queue error', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  await end.dispatchEvent('click', { detail: 0 });
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report synced.')).toBeVisible();
  await expect.poll(() => writes.length).toBe(1);

  await page.evaluate(() => {
    const nativeTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (storeNames, mode, options) {
      const transaction = nativeTransaction.call(this, storeNames, mode, options);
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      if (this.name === 'race-results-timing-outbox' && mode === 'readwrite' && names.includes('device-finishes')) {
        queueMicrotask(() => transaction.abort());
      }
      return transaction;
    };
  });

  const reopen = page.getByRole('button', { name: 'Reopen wave' });
  await reopen.click();
  const writeError = page.getByRole('alert').filter({
    hasText: 'Couldn’t confirm the device report. Check the queue before trying again.',
  });
  await expect(writeError).toBeVisible();
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(reopen).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Hold to end wave' })).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ kind: 'end', entered_by: operatorId });
});

test('the finish screen explains an undo while reporting the original capture count', async ({ page, context }) => {
  const { writes, end } = await openAssignedWave(page);
  await context.setOffline(true);
  const bib = page.getByLabel('Bib number');
  for (const number of ['101', '102']) {
    await bib.fill(number);
    await bib.press('Enter');
    await expect(page.getByText(`Bib ${number} saved on this device.`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Undo last crossing' }).click();
  await expect(page.getByText('Undo saved on this device.')).toBeVisible();
  await end.click({ delay: 1_050 });
  const result = page.getByText('Wave ended. Recorded 2 crossings. 1 kept on this phone, 1 undone.');
  await expect(result).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText('Device report synced.')).toBeVisible();
  expect(writes.at(-1)).toMatchObject({ kind: 'end', crossing_count: 2, last_seq: 2 });
  await page.reload();
  await expect(result).toBeVisible();
});

test('the finish screen adds no undo note when nothing was undone', async ({ page, context }) => {
  const { end } = await openAssignedWave(page);
  await context.setOffline(true);
  const bib = page.getByLabel('Bib number');
  await bib.fill('101');
  await bib.press('Enter');
  await expect(page.getByText('Bib 101 saved on this device.')).toBeVisible();
  await end.click({ delay: 1_050 });
  await expect(page.getByRole('status').filter({ hasText: 'Wave ended.' })).toHaveText('Wave ended. Recorded 1 crossing.');
  await expect(page.getByText(/undone/)).toHaveCount(0);
});

test('ending the wave sits below the capture area with an ink outline', async ({ page }) => {
  const { end } = await openAssignedWave(page);
  const record = page.getByRole('button', { name: 'Record bib' });
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const [recordBox, endBox, captureBox] = await Promise.all([
    record.boundingBox(), end.boundingBox(), capture.boundingBox(),
  ]);
  if (!recordBox || !endBox || !captureBox) throw new Error('Record bib, End wave, or the capture area has no box');
  expect(endBox.y).toBeGreaterThan(recordBox.y + recordBox.height);
  // The end control is drawn with an ink outline, not a filled button that competes with Record bib.
  const look = await end.evaluate((node) => {
    const style = getComputedStyle(node);
    const root = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.style.backgroundColor = root.getPropertyValue('--color-surface').trim();
    probe.style.borderColor = root.getPropertyValue('--color-text').trim();
    probe.style.borderRadius = root.getPropertyValue('--radius').trim();
    probe.style.marginTop = 'var(--space-5)';
    document.body.append(probe);
    const expected = getComputedStyle(probe);
    const result = {
      border: style.borderTopWidth,
      fill: style.backgroundColor,
      ink: style.borderTopColor,
      radius: style.borderTopLeftRadius,
      surface: expected.backgroundColor,
      text: expected.borderTopColor,
      tokenRadius: expected.borderTopLeftRadius,
      apart: parseFloat(expected.marginTop),
    };
    probe.remove();
    return result;
  });
  expect(look.border).toBe('2px');
  expect(look.fill).not.toBe(look.ink);
  expect(look.fill).toBe(look.surface);
  expect(look.ink).toBe(look.text);
  expect(look.radius).toBe(look.tokenRadius);
  expect(endBox.y - (captureBox.y + captureBox.height)).toBeGreaterThanOrEqual(look.apart - 1);
});

test('ending a clean wave approves its results automatically, once per end report @smoke', async ({ page }) => {
  const calls: (string | undefined)[] = [];
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls.push(route.request().headers().authorization);
    return route.fulfill({ status: 201, json: { status: 'approved', snapshotSeq: 1 } });
  });
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Device report synced.')).toBeVisible();
  await expect(page.getByText('Results approved automatically.')).toBeVisible();
  // Once approved, the phone stops asking.
  const asked = calls.length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(500);
  expect(calls.length).toBe(asked);
  expect(new Set(calls)).toEqual(new Set(['Bearer fixture-access-token']));
});

test('a wave with a problem says what an official needs to check, and the phone stops asking', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls += 1;
    return route.fulfill({ json: { status: 'needs-attention', reasons: calls === 1 ? ['crossings', 'device_reports'] : [] } });
  });
  await page.clock.install();
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('An official needs to approve this wave on Wave review: some crossings need fixing; a phone’s end report is missing or doesn’t match its crossings.')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(30_000);
  expect(calls).toBe(1);
  // After a reload the server still says so, with nothing left to fix.
  await page.reload();
  await expect(page.getByText('An official needs to approve this wave on Wave review.', { exact: true })).toBeVisible();
});

test('the first phone to end keeps checking, and shows the approval once the last phone reports', async ({ page }) => {
  let answer: 'waiting' | 'failed' | 'approved' = 'failed';
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    if (answer === 'failed') return route.fulfill({ status: 503, json: { error: 'approval-unavailable' } });
    if (answer === 'waiting') return route.fulfill({ json: { status: 'waiting-for-reports' } });
    return route.fulfill({ json: { status: 'already-approved', snapshotSeq: 1 } });
  });
  await page.clock.install();
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  // The first request fails: the phone says it will try again.
  await expect(page.getByText('Couldn’t check the results yet.', { exact: false })).toBeVisible();
  // Reconnecting checks again: another phone still has to report.
  answer = 'waiting';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('Waiting for the other phones to end this wave and sync.')).toBeVisible();
  // The last phone reports and the server approves; the next check shows it.
  answer = 'approved';
  await page.clock.runFor(15_000);
  await expect(page.getByText('This wave is already approved.', { exact: false })).toBeVisible();
  await expect(page.getByText('This wave is already approved. If you changed anything since, an official needs to approve it again.')).toBeVisible();
});

test('a wave the server can’t score on its own asks for an official and stops checking', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls += 1;
    return route.fulfill({ json: { status: 'unsupported' } });
  });
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('An official needs to approve this wave on Wave review.')).toBeVisible();
  const asked = calls;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(500);
  expect(calls).toBe(asked);
});

// The session runs out, so the next approval check has to wait for a new one.
async function expireSessionAndCheck(page: Page) {
  await page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('sb-127-auth-token')!);
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ ...stored, expires_at: 1 }));
    window.dispatchEvent(new Event('online'));
  });
}

function answerRefresh(refresh: Route) {
  return refresh.fulfill({
    json: {
      access_token: 'fixture-new-token', refresh_token: 'fixture-refresh-token', token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: operatorId, aud: 'authenticated' },
    },
  });
}

test('reopening the wave stops an approval check that is still waiting on sign-in', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls += 1;
    return route.fulfill({ status: 503, json: { error: 'approval-unavailable' } });
  });
  let refresh: Route | undefined;
  await page.route('**/auth/v1/token?*', (route) => { refresh = route; });
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Couldn’t check the results yet.', { exact: false })).toBeVisible();

  const asked = calls;
  await expireSessionAndCheck(page);
  await expect.poll(() => refresh !== undefined).toBe(true);
  await page.getByRole('button', { name: 'Reopen wave' }).click();
  await expect(end).toBeVisible();
  await answerRefresh(refresh!);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('sb-127-auth-token'))).toContain('fixture-new-token');
  await page.waitForTimeout(500);
  expect(calls).toBe(asked);
});

test('a stalled sign-in check does not stop the later approval checks', async ({ page }) => {
  let answer = { status: 'waiting-for-reports' };
  await page.route('**/api/waves/fixture-wave/finalize', (route) => route.fulfill({ json: answer }));
  let refresh: Route | undefined;
  await page.route('**/auth/v1/token?*', (route) => { refresh = route; });
  await page.clock.install();
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Waiting for the other phones to end this wave and sync.')).toBeVisible();

  await expireSessionAndCheck(page);
  await expect.poll(() => refresh !== undefined).toBe(true);
  await page.clock.runFor(10_000);
  await expect(page.getByText('Couldn’t check the results yet.', { exact: false })).toBeVisible();

  answer = { status: 'approved' };
  await answerRefresh(refresh!);
  await page.clock.runFor(15_000);
  await expect(page.getByText('Results approved automatically.')).toBeVisible();
});

test('a wave reopened in another tab is not sent for approval', async ({ page, context }) => {
  let calls = 0;
  await context.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls += 1;
    return route.fulfill({ json: { status: 'waiting-for-reports' } });
  });
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Waiting for the other phones to end this wave and sync.')).toBeVisible();

  // The other tab reopens the wave, but its report can't sync.
  const otherTab = await context.newPage();
  await openAssignedWave(otherTab, { acknowledgeWrites: false, waitUntilReady: false });
  await otherTab.getByRole('button', { name: 'Reopen wave' }).click();
  await expect(otherTab.getByRole('button', { name: 'Hold to end wave' })).toBeVisible();

  const asked = calls;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(end).toBeVisible();
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
  expect(calls).toBe(asked);
});

test('an approval is not shown for a newer end report from another tab', async ({ page, context }) => {
  await context.route('**/api/waves/fixture-wave/finalize', (route) => route.fulfill({
    status: 201, json: { status: 'approved', snapshotSeq: 1 },
  }));
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Results approved automatically.')).toBeVisible();

  // The other tab reopens the wave and ends it again, with neither report synced.
  const otherTab = await context.newPage();
  const other = await openAssignedWave(otherTab, { acknowledgeWrites: false, waitUntilReady: false });
  await otherTab.getByRole('button', { name: 'Reopen wave' }).click();
  await other.end.click({ delay: 1_050 });
  await expect(otherTab.getByText('Device report waiting to sync.')).toBeVisible();

  await page.unroute(/\/rest\/v1\/(crossings|device_wave_events)\?/);
  await page.route(/\/rest\/v1\/(crossings|device_wave_events)\?/, (route) => route.abort('connectionreset'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();
  await expect(page.getByText('Results approved automatically.')).toHaveCount(0);
});

test('a phone that is not allowed to approve says nothing and stops asking', async ({ page }) => {
  const calls: { method: string; authorization: string | undefined }[] = [];
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls.push({ method: route.request().method(), authorization: route.request().headers().authorization });
    return route.fulfill({ json: { status: 'forbidden' } });
  });
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Device report synced.')).toBeVisible();
  await expect(page.getByText('An official needs to approve this wave on Wave review.')).toHaveCount(0);
  await expect(page.getByText('Couldn’t check the results yet.', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Results approved automatically.')).toHaveCount(0);
  const asked = calls.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(500);
  expect(calls).toEqual([{ method: 'POST', authorization: 'Bearer fixture-access-token' }]);
  expect(calls.length).toBe(asked);
});

test('a missing gun time or results that cannot be scored names what an official checks', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls += 1;
    return route.fulfill({ json: { status: 'needs-attention', reasons: ['gun_time', 'invalid_results', 'lap_count'] } });
  });
  const { end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
  await expect(page.getByText('An official needs to approve this wave on Wave review: no gun time is recorded; the crossings, gun time or rider rulings can’t be scored as recorded; lap_count.')).toBeVisible();
  const asked = calls;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(500);
  expect(calls).toBe(asked);
});

test('a phone with no session says nothing, then asks once it is signed in again', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/waves/fixture-wave/finalize', (route) => {
    calls += 1;
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers().authorization).toBe('Bearer fixture-access-token');
    return route.fulfill({ status: 201, json: { status: 'approved', snapshotSeq: 1 } });
  });
  await page.clock.install();
  const { end } = await openAssignedWave(page);
  await page.evaluate(() => localStorage.removeItem('sb-127-auth-token'));
  await end.click({ delay: 1_050 });
  await expect(page.getByText('Device report synced.')).toBeVisible();
  await page.clock.runFor(1_000);
  expect(calls).toBe(0);
  await expect(page.getByText('Couldn’t check the results yet.', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Results approved automatically.')).toHaveCount(0);

  await page.evaluate((id: string) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id, aud: 'authenticated' },
    }));
    window.dispatchEvent(new Event('focus'));
  }, operatorId);
  await expect(page.getByText('Results approved automatically.')).toBeVisible();
  expect(calls).toBe(1);
  await page.clock.runFor(30_000);
  expect(calls).toBe(1);
});
