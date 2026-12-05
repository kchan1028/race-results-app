// @covers src/app/time/end-wave-control.tsx
// @covers src/app/time/end-wave-control.module.css
// @covers src/app/time/timing-console.tsx
// @covers src/app/time/capture-form.tsx
// @covers src/client/outbox/index.ts
import { expect, test, type Page, type Route } from '@playwright/test';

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
      event_name: 'Fixture Criterium', active_from_ms: 0,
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
  }
  return { writes, end };
}

async function holdRingAnimation(page: Page) {
  return page.getByRole('button', { name: 'Hold to end wave' }).evaluate((button) => (
    getComputedStyle(button, '::before').animationName
  ));
}

test('a timer ends, resumes and reports a wave while recording remains available', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-timer', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{ race_id: 'fixture-wave', device_id: 'fixture-device', wave_name: 'Junior wave',
      event_name: 'Fixture Criterium', active_from_ms: 0 }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  const writes: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/(crossings|device_wave_events)\?/, (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 201 });
  });

  await page.goto('/time/fixture-wave');
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);
  const bib = page.getByLabel('Bib number');
  await bib.fill('101');
  await bib.press('Enter');
  await expect(page.getByText('Bib 101 saved on this device.')).toBeVisible();

  const end = page.getByRole('button', { name: 'Hold to end wave' });
  await end.click();
  await expect(end).toBeVisible();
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('releasing the end control before one second does not end the wave @smoke', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  await end.click({ button: 'right' });
  await expect(end).toHaveAttribute('data-holding', 'false');
  await expect(end).toHaveText('Hold to end wave');

  const box = await end.boundingBox();
  if (!box) throw new Error('End wave control has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(end).toHaveAttribute('data-holding', 'true');
  await expect(end).toHaveText('Keep holding…');
  await expect.poll(() => holdRingAnimation(page)).not.toBe('none');
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect(end).toHaveAttribute('data-holding', 'false');
  await expect(end).toHaveText('Hold to end wave');
  await page.waitForTimeout(1_100);
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);

  for (const key of ['Space', 'Enter'] as const) {
    await end.focus();
    await page.keyboard.down(key);
    await expect(end).toHaveAttribute('data-holding', 'true');
    await expect(end).toHaveText('Keep holding…');
    await page.keyboard.up(key);
    await expect(end).toHaveAttribute('data-holding', 'false');
    await expect(end).toHaveText('Hold to end wave');
    await page.waitForTimeout(1_100);
    await expect(page.getByText(/Wave ended/)).toHaveCount(0);
  }

  await end.focus();
  await page.keyboard.down('Space');
  await expect(end).toHaveAttribute('data-holding', 'true');
  await end.blur();
  await page.keyboard.up('Space');
  await expect(end).toHaveAttribute('data-holding', 'false');
  await page.waitForTimeout(1_100);
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reopen wave' })).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

test('the hold ring does not run when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { end } = await openAssignedWave(page);
  const box = await end.boundingBox();
  if (!box) throw new Error('End wave control has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(end).toHaveAttribute('data-holding', 'true');
  await expect.poll(() => holdRingAnimation(page)).toBe('none');
  await page.mouse.up();
  await expect(end).toHaveText('Hold to end wave');
});

test('a keyboard click ends the wave without the hold timer', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  await end.evaluate((button) => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
  });
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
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
});

test('ending with no crossings stays on screen after reload once the report syncs @smoke', async ({ page }) => {
  const { writes, end } = await openAssignedWave(page);
  await end.click({ delay: 1_050 });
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

  await page.getByRole('button', { name: 'Reopen wave' }).click();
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
});

test('a failed queue read tells the timer to reload', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name?: string, version?: number) => {
      if (name !== 'race-results-timing-outbox') return nativeOpen(name, version);
      const request = {} as IDBOpenDBRequest;
      request.error = new DOMException('The timing database is unavailable', 'UnknownError');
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
