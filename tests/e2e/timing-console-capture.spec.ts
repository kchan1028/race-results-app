// @covers src/app/time/**
// @covers src/client/outbox/**
// @covers src/app/status-icon.tsx
// @covers src/app/globals.css
import { expect, test, type Page } from '@playwright/test';

const operatorId = '00000000-0000-4000-8000-000000000001';

const juniorWave = {
  race_id: 'fixture-wave',
  device_id: 'fixture-device',
  event_name: 'Fixture Criterium',
  wave_name: 'Junior wave',
  active_from_ms: 0,
  role: 'primary',
};

async function signInTimer(page: Page) {
  await page.addInitScript((id: string) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id, aud: 'authenticated' },
    }));
  }, operatorId);
}

async function stubTiming(page: Page, waves: unknown, serverEpochMs: number) {
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: waves }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: serverEpochMs }));
}

async function queuedPayloads(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      const rows = await new Promise<Array<{ payload: Record<string, unknown> }>>((resolve, reject) => {
        const request = database.transaction('writes', 'readonly').objectStore('writes').getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      return rows.map((row) => row.payload);
    } finally {
      database.close();
    }
  });
}

test.beforeEach(async ({ page }) => {
  // Keep queued captures available for the form assertions unless a test handles sync.
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
});

test('offline captures survive reopening and sync once after a lost reply @smoke', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const bodies = new Map<string, { client_id: string; bib: number | null }>();
  const attempts: string[] = [];
  await page.route('**/rest/v1/crossings?*', async (route) => {
    const row = route.request().postDataJSON();
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('on_conflict')).toBe('client_id,race_id,device_id,operator_id');
    expect(route.request().headers().prefer).toContain('resolution=ignore-duplicates');
    attempts.push(row.client_id);
    if (!bodies.has(row.client_id)) bodies.set(row.client_id, row);
    if (attempts.length === 1) await route.abort('connectionreset');
    else await route.fulfill({ status: 201 });
  });
  await page.goto('/time');
  await page.getByRole('link', { name: 'Fixture Criterium · Junior wave' }).click();
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
  await expect(page.getByText('No saved gun time')).toBeVisible();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('101');
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('Bib 101 saved on this device.');
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  await expect(bib).toBeFocused();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);
  expect(attempts).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Retry sync' })).toBeVisible();
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  await page.reload();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  expect(attempts).toHaveLength(3);
  expect(attempts[0]).toBe(attempts[1]);
  expect([...bodies.values()].map((row) => row.bib)).toEqual([101, null]);
});

test('the wave clock runs offline and uses the corrected start on reconnect @smoke', async ({ page, context }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now - 62_000 }], now - 2000);

  await page.goto('/time');
  await page.getByRole('link', { name: 'Fixture Criterium · Junior wave' }).click();
  const waveTime = page.getByText(/^Wave time/);
  await expect(waveTime).toHaveText('Wave time 0:01:00');

  await context.setOffline(true);
  await page.clock.setFixedTime(now + 3000);
  await expect(waveTime).toHaveText('Wave time 0:01:03');

  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now - 57_000 }], now + 1000);
  await context.setOffline(false);
  await expect(waveTime).toHaveText('Wave time 0:00:58');
});

test('an open wave picks up a saved start and corrections without resetting the capture form @smoke', async ({ page, context }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.install({ time: now - 1000 });
  await page.clock.pauseAt(now);
  await signInTimer(page);
  let gunTime: number | null = null;
  let assignmentReads = 0;
  let clockReads = 0;
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => {
    assignmentReads += 1;
    if (assignmentReads === 2) return; // Leave the first background request stalled.
    return route.fulfill({ json: [{ ...juniorWave, gun_time_ms: gunTime }] });
  });
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => {
    clockReads += 1;
    return route.fulfill({ json: now - 2000 });
  });

  await page.goto('/time/fixture-wave');
  await expect(page.getByText('No saved gun time')).toBeVisible();
  const bib = page.getByLabel('Bib number');
  await bib.fill('103');

  const abortedPoll = page.waitForEvent('requestfailed', (request) =>
    request.url().endsWith('/rpc/list_my_timing_assignments'));
  await page.clock.runFor(5000);
  await expect.poll(() => assignmentReads).toBe(2);
  await page.clock.runFor(8000);
  await abortedPoll;
  await expect(page.getByText('No saved gun time')).toBeVisible();
  await expect(bib).toHaveValue('103');

  gunTime = now - 48_000;
  await page.clock.runFor(2000);
  const waveTime = page.getByText(/^Wave time/);
  await expect(waveTime).toHaveText('Wave time 0:01:01');
  await expect(bib).toHaveValue('103');

  gunTime = now - 45_000;
  await page.clock.runFor(5000);
  await expect(waveTime).toHaveText('Wave time 0:01:03');
  await expect(bib).toHaveValue('103');
  expect(clockReads).toBe(1);

  await context.setOffline(true);
  const readsBeforeOffline = assignmentReads;
  await page.clock.runFor(5000);
  await expect(waveTime).toHaveText('Wave time 0:01:08');
  expect(assignmentReads).toBe(readsBeforeOffline);
});

test('a null gun time stays blank and the clock waits until the start', async ({ page }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: null }], now);

  await page.goto('/time/fixture-wave');
  await expect(page.getByText('No saved gun time')).toBeVisible();
  await expect(page.getByText(/^Wave time/)).toHaveCount(0);

  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now + 5_000 }], now);
  await page.reload();
  const waveTime = page.getByText(/^Wave time/);
  await expect(waveTime).toHaveText('Wave time 0:00:00');
  await page.clock.setFixedTime(now + 4_000);
  await expect(waveTime).toHaveText('Wave time 0:00:00');
  await page.clock.setFixedTime(now + 6_000);
  await expect(waveTime).toHaveText('Wave time 0:00:01');
});

test('the wave clock shows whole hours and keeps minutes under 60', async ({ page }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now - 3_665_000 }], now);

  await page.goto('/time/fixture-wave');
  await expect(page.getByText(/^Wave time/)).toHaveText('Wave time 1:01:05');
});

test('a capture while online is sent once and leaves the queue empty @smoke', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const attempts: string[] = [];
  await page.route('**/rest/v1/crossings?*', async (route) => {
    attempts.push(route.request().postDataJSON().client_id);
    await route.fulfill({ status: 201 });
  });
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await capture.getByRole('textbox', { name: 'Bib number' }).fill('42');
  await capture.getByRole('button', { name: 'Record bib' }).click();
  await expect(capture.getByRole('status')).toHaveText('Bib 42 saved on this device.');
  await expect.poll(() => attempts.length).toBe(1);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry sync' })).toHaveCount(0);
  await expect(page.getByText('Offline. Captures stay on this device.')).toHaveCount(0);
  expect(await queuedPayloads(page)).toEqual([]);
});

test('retry sync resends the same capture and clears it on screen', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const attempts: string[] = [];
  await page.route('**/rest/v1/crossings?*', async (route) => {
    attempts.push(route.request().postDataJSON().client_id);
    if (attempts.length === 1) await route.abort('connectionreset');
    else await route.fulfill({ status: 201 });
  });
  await page.goto('/time/fixture-wave');
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await capture.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
  await expect(page.getByText('Offline. Captures stay on this device.')).toBeVisible();
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Unknown rider']);
  expect(attempts).toHaveLength(0);

  await context.setOffline(false);
  const retry = page.getByRole('button', { name: 'Retry sync' });
  await expect(retry).toBeVisible();
  await expect(page.getByText('Timing sync paused.')).toBeVisible();
  await expect(page.getByText('Offline. Captures stay on this device.')).toHaveCount(0);
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  expect(attempts).toHaveLength(1);

  await retry.click();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await expect(page.getByText('Timing sync paused.')).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toBe(attempts[1]);
  expect(await queuedPayloads(page)).toEqual([]);
});

test('a signed-out timer is sent to sign in before any wave opens @smoke', async ({ page }) => {
  await page.goto('/time');
  const signIn = page.getByRole('link', { name: 'Sign in to time a wave' });
  await expect(signIn).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
  await signIn.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Staff sign-in' })).toBeVisible();
});

test('a clock more than 200 ms off warns the timer and is stored with the crossing', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], 0);
  await page.goto('/time/fixture-wave');
  await expect(page.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeVisible();
  await expect(page.getByText('Fixture Criterium', { exact: true })).toBeVisible();
  const warning = page.getByText(/Clock offset \d+ ms\. Check the device clock\./);
  await expect(warning).toBeVisible();
  const displayedOffset = Number((await warning.innerText()).match(/\d+/)?.[0]);
  expect(displayedOffset).toBeGreaterThan(200);

  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await capture.getByRole('textbox', { name: 'Bib number' }).fill('15');
  await capture.getByRole('button', { name: 'Record bib' }).click();
  await expect(capture.getByRole('status')).toHaveText('Bib 15 saved on this device.');

  const [payload] = await queuedPayloads(page);
  expect(payload).toMatchObject({
    bib: 15,
    deviceId: juniorWave.device_id,
    operatorId,
    source: 'manual',
    version: 1,
    state: 'accepted',
    deleted: false,
    deviceSeq: 1,
    clockOffsetMs: displayedOffset,
  });
  expect(payload.crossedAtMs).toBe(payload.capturedAtMs);
  expect(payload.crossingId).toEqual(expect.any(String));
});

test('the wave name and a clock warning stay in view while the timer scrolls the console @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], 0);
  await page.goto('/time/fixture-wave');
  const title = page.getByRole('heading', { level: 1, name: 'Junior wave' });
  const status = title.locator('xpath=ancestor::header');
  const warning = status.getByText(/Clock offset \d+ ms\. Check the device clock\./);
  await expect(warning).toBeVisible();
  // The warning carries the shared exclamation mark and a word, not colour alone.
  await expect(warning.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expect(warning.locator('svg[aria-hidden="true"] path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(warning.locator('svg[aria-hidden="true"]')).toHaveCSS('stroke-width', '2px');
  await expect(warning).toHaveAttribute('data-tone', 'attention');
  await expect(warning).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(warning).toHaveCSS('font-weight', '600');
  // Event and wave clock share the pinned strip with the offset.
  const facts = status.getByText('Fixture Criterium', { exact: true }).locator('xpath=..');
  await expect(facts).toContainText('No saved gun time');
  await expect(facts).toContainText(/Clock offset \d+ ms\. Check the device clock\./);

  const undo = page.getByRole('button', { name: 'Undo last crossing' });
  await undo.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(title).toBeInViewport();
  await expect(warning).toBeInViewport();
  await expect(status.getByText('Fixture Criterium', { exact: true })).toBeInViewport();
  await expect(status.getByText('No saved gun time')).toBeInViewport();
  // The pinned status never covers the control the timer scrolled to.
  const statusBottom = await title.evaluate((h) => h.closest('header')!.getBoundingClientRect().bottom);
  const undoTop = (await undo.boundingBox())!.y;
  expect(undoTop).toBeGreaterThanOrEqual(statusBottom);
});

test('a clock within 200 ms stays in the status bar without a warning @smoke', async ({ page }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  // Server clock 200 ms ahead of the device: on the limit, still plain.
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now - 5_000 }], now + 200);
  await page.goto('/time/fixture-wave');

  const status = page.locator('main header');
  await expect(status.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeVisible();
  const facts = status.getByText('Fixture Criterium', { exact: true }).locator('xpath=..');
  await expect(facts.getByText('Wave time 0:00:05')).toBeVisible();
  const offset = facts.getByText('Clock offset -200 ms', { exact: true });
  await expect(offset).toBeVisible();
  await expect(offset.locator('svg')).toHaveCount(0);
  await expect(offset).not.toHaveAttribute('data-tone', 'attention');
  await expect(page.getByText(/Check the device clock/)).toHaveCount(0);

  // One millisecond past the limit, either direction, warns in the same strip.
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now - 5_000 }], now + 201);
  await page.reload();
  const drift = status.getByText('Clock offset -201 ms. Check the device clock.', { exact: true });
  await expect(drift).toBeVisible();
  await expect(drift).toHaveAttribute('data-tone', 'attention');
  await expect(drift.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expect(drift.locator('svg[aria-hidden="true"] path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(drift.locator('svg[aria-hidden="true"]')).toHaveCSS('stroke-width', '2px');
  await expect(drift).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(status.getByText('Fixture Criterium', { exact: true })).toBeVisible();
  await expect(status.getByText('Wave time 0:00:05')).toBeVisible();
});

test('offline and a paused sync warn inside the pinned status with an icon', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);
  // Going offline is reported when the next capture flushes the queue.
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await capture.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');

  const status = page.locator('main header');
  const offline = status.getByRole('status');
  await expect(offline).toHaveText('Offline. Captures stay on this device.');
  await expect(offline.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expect(offline.locator('svg[aria-hidden="true"] path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(offline.locator('svg[aria-hidden="true"]')).toHaveCSS('stroke-width', '2px');
  await expect(offline).toHaveCSS('color', 'rgb(138, 59, 0)');

  const undo = page.getByRole('button', { name: 'Undo last crossing' });
  await undo.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(offline).toBeInViewport();
  await expect(status.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeInViewport();

  await context.setOffline(false);
  const paused = status.getByText(/Timing sync paused/);
  await expect(paused).toBeVisible();
  await expect(paused.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expect(paused.locator('svg[aria-hidden="true"] path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(paused.locator('svg[aria-hidden="true"]')).toHaveCSS('stroke-width', '2px');
  await expect(paused).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(paused.getByRole('button', { name: 'Retry sync' })).toBeVisible();
  await expect(status.getByRole('status')).toHaveCount(0);
  await expect(paused).toBeInViewport();
});

test('with a clock warning and a paused sync, the pinned status leaves most of a phone for the keypad', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  // A four-digit offset is the longest warning line a drifting phone usually shows.
  await stubTiming(page, [juniorWave], now - 1205);
  await page.goto('/time/fixture-wave');
  const status = page.locator('main header');
  await expect(status.getByText(/Clock offset \d+ ms\. Check the device clock\./)).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  await context.setOffline(false);
  await expect(status.getByRole('button', { name: 'Retry sync' })).toBeVisible();

  const height = (await status.boundingBox())!.height;
  // Before the phone layout it took a third of this screen (222 px). Now it stays near a quarter,
  // with room for wider system fonts, so most of the keypad stays in view under it.
  expect(height).toBeLessThanOrEqual(180);
  // Warnings keep their 44 px targets on a phone.
  expect((await status.getByRole('button', { name: 'Retry sync' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('the wave list keeps the page title and does not pin a status bar', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time');
  await expect(page.getByRole('heading', { level: 1, name: 'Timing console' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fixture Criterium · Junior wave' })).toBeVisible();
  await expect(page.locator('main header')).toHaveCount(0);
  await expect(page.getByText(/^Clock offset /)).toHaveCount(0);
  await expect(page.getByText(/^Wave time/)).toHaveCount(0);
});

test('a control focused after scrolling is never hidden under the pinned status', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], 0);
  await page.goto('/time/fixture-wave');
  const title = page.getByRole('heading', { level: 1, name: 'Junior wave' });
  await expect(page.getByText(/Clock offset \d+ ms\. Check the device clock\./)).toBeVisible();
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  const undo = page.getByRole('button', { name: 'Undo last crossing' });
  await undo.scrollIntoViewIfNeeded();
  // Put the end-wave control just under the pinned strip, where it would be covered.
  await end.evaluate((button) => {
    // The pinned wave status, not the app bar above the page.
    const header = document.querySelector('main header')!;
    window.scrollBy(0, button.getBoundingClientRect().top - header.getBoundingClientRect().bottom + 20);
  });
  await end.focus();
  const statusBottom = await title.evaluate((h) => h.closest('header')!.getBoundingClientRect().bottom);
  expect((await end.boundingBox())!.y).toBeGreaterThanOrEqual(statusBottom - 1);
});

test('on a short screen the status scrolls with the page instead of covering the keypad', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], 0);
  await page.goto('/time/fixture-wave');
  const title = page.getByRole('heading', { level: 1, name: 'Junior wave' });
  await expect(title).toBeVisible();
  await page.getByRole('button', { name: 'Undo last crossing' }).scrollIntoViewIfNeeded();
  await expect(title).not.toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.style.scrollPaddingTop)).toBe('');
});

/** Holds the timing outbox open so the status can show "Opening timing queue…" before the count. */
async function holdTimingQueue(page: Page) {
  await page.addInitScript(() => {
    const realOpen = IDBFactory.prototype.open;
    const starts: Array<() => void> = [];
    let released = false;
    (window as unknown as { __releaseTimingQueue?: () => void }).__releaseTimingQueue = () => {
      released = true;
      for (const start of starts) start();
      starts.length = 0;
    };
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      if (released || name !== 'race-results-timing-outbox') return realOpen.call(this, name, version);
      let opened: IDBOpenDBRequest | undefined;
      const handlers: Record<'onupgradeneeded' | 'onsuccess' | 'onerror', ((event: Event) => void) | null> = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const proxy = {} as IDBOpenDBRequest;
      (['onupgradeneeded', 'onsuccess', 'onerror'] as const).forEach((key) => {
        Object.defineProperty(proxy, key, {
          configurable: true,
          enumerable: true,
          get: () => handlers[key],
          set: (fn: ((event: Event) => void) | null) => {
            handlers[key] = fn;
            if (!opened) return;
            if (key === 'onupgradeneeded') opened.onupgradeneeded = fn as IDBOpenDBRequest['onupgradeneeded'];
            else if (key === 'onsuccess') opened.onsuccess = fn;
            else opened.onerror = fn;
          },
        });
      });
      Object.defineProperty(proxy, 'result', { get: () => opened?.result });
      Object.defineProperty(proxy, 'transaction', { get: () => opened?.transaction ?? null });
      Object.defineProperty(proxy, 'error', { get: () => opened?.error ?? null });
      starts.push(() => {
        opened = realOpen.call(indexedDB, name, version);
        opened.onupgradeneeded = handlers.onupgradeneeded as IDBOpenDBRequest['onupgradeneeded'];
        opened.onsuccess = handlers.onsuccess;
        opened.onerror = handlers.onerror;
      });
      return proxy;
    };
  });
}

test('the waiting count sits in the pinned status and stays in view after a capture @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  const status = page.getByRole('heading', { level: 1, name: 'Junior wave' }).locator('xpath=ancestor::header');
  await expect(status.getByText('0 waiting to sync')).toBeVisible();
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await expect(capture.getByText(/waiting to sync/)).toHaveCount(0);

  await capture.getByRole('textbox', { name: 'Bib number' }).fill('15');
  await capture.getByRole('button', { name: 'Record bib' }).click();
  await expect(capture.getByRole('status')).toHaveText('Bib 15 saved on this device.');
  await expect(status.getByText('1 waiting to sync')).toBeVisible();
  await page.getByRole('button', { name: 'Undo last crossing' }).scrollIntoViewIfNeeded();
  await expect(status.getByText('1 waiting to sync')).toBeInViewport();
});

test('the status bar says the queue is opening until the waiting count replaces it @smoke', async ({ page }) => {
  await holdTimingQueue(page);
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');

  const status = page.getByRole('heading', { level: 1, name: 'Junior wave' }).locator('xpath=ancestor::header');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await expect(status.getByText('Opening timing queue…')).toBeVisible();
  await expect(capture.getByText('Opening timing queue…')).toHaveCount(0);
  await expect(capture.getByText(/waiting to sync/)).toHaveCount(0);

  await page.evaluate(() => {
    (window as unknown as { __releaseTimingQueue: () => void }).__releaseTimingQueue();
  });
  await expect(status.getByText('0 waiting to sync')).toBeVisible();
  await expect(status.getByText('Opening timing queue…')).toHaveCount(0);
  await expect(capture.getByText(/waiting to sync|Opening timing queue/)).toHaveCount(0);
});

test('undo and a cleared sync update the waiting count in the status bar', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const attempts: string[] = [];
  await page.route('**/rest/v1/crossings?*', async (route) => {
    attempts.push(route.request().postDataJSON().client_id);
    // Coming back online sends the first queued write and pauses. Retry then sends both.
    if (attempts.length === 1) await route.abort('connectionreset');
    else await route.fulfill({ status: 201 });
  });
  await page.goto('/time/fixture-wave');

  const status = page.getByRole('heading', { level: 1, name: 'Junior wave' }).locator('xpath=ancestor::header');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await expect(status.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);
  await capture.getByRole('textbox', { name: 'Bib number' }).fill('15');
  await capture.getByRole('button', { name: 'Record bib' }).click();
  await expect(capture.getByRole('status')).toHaveText('Bib 15 saved on this device.');
  await expect(status.getByText('1 waiting to sync')).toBeVisible();

  await capture.getByRole('button', { name: 'Undo last crossing' }).click();
  await expect(capture.getByRole('status')).toHaveText('Undo saved on this device.');
  await expect(status.getByText('2 waiting to sync')).toBeVisible();
  await expect(capture.getByText(/waiting to sync/)).toHaveCount(0);

  await context.setOffline(false);
  const retry = page.getByRole('button', { name: 'Retry sync' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(status.getByText('0 waiting to sync')).toBeVisible();
  await expect(capture.getByText(/waiting to sync/)).toHaveCount(0);
  await capture.getByRole('button', { name: 'Undo last crossing' }).scrollIntoViewIfNeeded();
  await expect(status.getByText('0 waiting to sync')).toBeInViewport();
});

test('a capture before the device window starts stays out of the queue', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [{ ...juniorWave, active_from_ms: 9_000_000_000_000 }], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await bib.fill('7');
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText(
    'This device window hasn’t started. Check the device clock and try again.',
  );
  await capture.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(capture.getByRole('status')).toHaveText(
    'This device window hasn’t started. Check the device clock and try again.',
  );
  await bib.press('m');
  await expect(bib).toHaveValue('7');
  await expect(capture.getByRole('status')).toHaveText(
    'This device window hasn’t started. Check the device clock and try again.',
  );
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveCount(0);
  expect(await queuedPayloads(page)).toEqual([]);
});

test('an invalid bib cannot be recorded, and the phone targets stay easy to tap', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  const record = capture.getByRole('button', { name: 'Record bib' });
  const unknown = capture.getByRole('button', { name: 'Unknown rider' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(record).toBeDisabled();
  await expect(unknown).toBeEnabled();
  expect((await bib.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  expect((await record.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  expect((await unknown.boundingBox())?.height).toBeGreaterThanOrEqual(56);

  for (const value of ['0', '2147483648', '12a']) {
    await bib.fill(value);
    await expect(record).toBeDisabled();
  }
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('');
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await bib.fill('2147483647');
  await expect(record).toBeEnabled();
  await record.click();
  await expect(capture.getByRole('status')).toHaveText('Bib 2147483647 saved on this device.');
  await expect(bib).toHaveValue('');
  await expect(bib).toBeFocused();
  await unknown.click();
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 2147483647']);
});

test('only the eight newest queued crossings are listed', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  for (let number = 1; number <= 9; number += 1) {
    await bib.fill(String(number));
    await bib.press('Enter');
    await expect(capture.getByRole('status')).toHaveText(`Bib ${number} saved on this device.`);
  }
  await expect(page.getByText('9 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(
    ['Bib 9', 'Bib 8', 'Bib 7', 'Bib 6', 'Bib 5', 'Bib 4', 'Bib 3', 'Bib 2'],
  );
});

test('a queued crossing stays on its own wave', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [
    juniorWave,
    { ...juniorWave, race_id: 'other-wave', device_id: 'other-device', wave_name: 'Senior wave' },
  ], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await bib.fill('5');
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('Bib 5 saved on this device.');

  await page.goto('/time/other-wave');
  await expect(page.getByRole('heading', { level: 1, name: 'Senior wave' })).toBeVisible();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveCount(0);

  await page.goto('/time/fixture-wave');
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Bib 5']);
});

test('no assignment, a failed load, or another wave’s address does not open the capture form', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [], Date.now());
  // A successful load is now kept for this tab. The refusal below has to happen
  // before that, or the empty list would be shown again instead of the load error.
  await page.unroute('**/rest/v1/rpc/list_my_timing_assignments');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    status: 500,
    json: { message: 'unavailable' },
  }));
  await page.goto('/time');
  await expect(page.getByText('Couldn’t load timing assignments. Reconnect and reload.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);

  await page.unroute('**/rest/v1/rpc/list_my_timing_assignments');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: [] }));
  await page.goto('/time');
  await expect(page.getByText('You have no open timing assignments.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);

  await page.unroute('**/rest/v1/rpc/list_my_timing_assignments');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: [juniorWave] }));
  await page.goto('/time/not-this-wave');
  await expect(page.getByRole('heading', { level: 1, name: 'Timing console' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fixture Criterium · Junior wave' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
});

test('a refused sprint correction stays visible and later corrections can sync @smoke', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const writes: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/crossings?*', (route) => {
    const row = route.request().postDataJSON();
    writes.push(row);
    if (row.unresolved_sprint && row.crossing_id === writes[0].crossing_id) {
      return route.fulfill({ status: 400, json: { code: 'P0010', message: 'Correction refused' } });
    }
    return route.fulfill({ status: 201 });
  });
  await page.goto('/time/fixture-wave');
  const mark = page.getByRole('button', { name: 'Unknown rider' });
  await mark.click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await mark.click();
  await expect.poll(() => writes.length).toBe(2);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Mark crossing 1 as unresolved sprint' }).click();
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await page.getByRole('button', { name: 'Mark crossing 2 as unresolved sprint' }).click();
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  expect(writes).toHaveLength(2);

  await context.setOffline(false);
  const unknowns = page.getByRole('region', { name: 'Unknown crossings on this device' });
  await expect(unknowns.getByText('Sprint correction refused. Ask the official to review this crossing.')).toBeVisible();
  await expect(unknowns.getByText('Unresolved sprint', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Mark crossing \d+ as unresolved sprint/ })).toHaveCount(0);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  expect(writes.slice(2)).toMatchObject(writes.slice(0, 2).map((original) => ({
    crossing_id: original.crossing_id,
    crossed_at_ms: original.crossed_at_ms,
    clock_offset_ms: original.clock_offset_ms,
    bib: null,
    version: 2,
    unresolved_sprint: true,
  })));
  expect(writes.slice(2).every((revision) => !Object.hasOwn(revision, 'device_seq') && !Object.hasOwn(revision, 'capture_id'))).toBe(true);

  await page.reload();
  await expect(page.getByRole('region', { name: 'Unknown crossings on this device' })
    .getByText('Sprint correction refused. Ask the official to review this crossing.')).toBeVisible();
  await expect(page.getByText('Unresolved sprint', { exact: true })).toHaveCount(1);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  expect(writes).toHaveLength(4);
});

test('each unknown crossing shows its wave time so the timer can tell them apart', async ({ page }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  // The device clock runs 2 s ahead of the server, and the gun went 62 s ago by the device clock.
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now - 62_000 }], now - 2000);
  await page.route('**/rest/v1/crossings?*', (route) => route.fulfill({ status: 201 }));
  await page.goto('/time/fixture-wave');
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  // A bunch sprint: the next wheel crosses 340 ms later, inside the same second.
  await page.clock.setFixedTime(now + 340);
  await page.getByRole('button', { name: 'Unknown rider' }).click();

  const unknowns = page.getByRole('region', { name: 'Unknown crossings on this device' });
  await expect(unknowns.getByRole('listitem')).toHaveText([/Wave time 0:01:00\.34/, /Wave time 0:01:00\.00/]);
  const sprint = unknowns.getByRole('button', { name: 'Mark crossing 1 at 0:01:00.00 as unresolved sprint' });
  await expect(sprint).toBeVisible();
  await expect(unknowns.getByRole('button', { name: 'Mark crossing 2 at 0:01:00.34 as unresolved sprint' })).toBeVisible();
  // A real pointer tints this secondary action with the page surface, not the filled-button hover.
  const before = await sprint.evaluate((node) => getComputedStyle(node).backgroundColor);
  await sprint.hover();
  const hovered = await sprint.evaluate((node) => {
    const fill = getComputedStyle(node).backgroundColor;
    const root = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.style.backgroundColor = root.getPropertyValue('--color-surface').trim();
    document.body.append(probe);
    const surface = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = root.getPropertyValue('--color-accent-strong').trim();
    const accentStrong = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { fill, surface, accentStrong };
  });
  expect(hovered.fill).toBe(hovered.surface);
  expect(hovered.fill).not.toBe(hovered.accentStrong);
  expect(hovered.fill).not.toBe(before);
});

test('an unknown crossing before the gun shows a negative wave time, not the gun itself', async ({ page }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.setFixedTime(now);
  await signInTimer(page);
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: now + 3000 }], now);
  await page.route('**/rest/v1/crossings?*', (route) => route.fulfill({ status: 201 }));
  await page.goto('/time/fixture-wave');
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  const unknowns = page.getByRole('region', { name: 'Unknown crossings on this device' });
  await expect(unknowns.getByRole('listitem')).toHaveText([/Wave time -0:00:03\.00/]);
  await expect(unknowns.getByRole('button', { name: 'Mark crossing 1 at -0:00:03.00 as unresolved sprint' })).toBeVisible();
});

test('an unknown crossing before the gun time is saved says so instead of a wave time', async ({ page }) => {
  await signInTimer(page);
  await stubTiming(page, [{ ...juniorWave, gun_time_ms: null }], Date.now());
  await page.route('**/rest/v1/crossings?*', (route) => route.fulfill({ status: 201 }));
  await page.goto('/time/fixture-wave');
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  const unknowns = page.getByRole('region', { name: 'Unknown crossings on this device' });
  await expect(unknowns.getByText('Before the gun time was saved')).toBeVisible();
  await expect(unknowns.getByRole('button', { name: 'Mark crossing 1 as unresolved sprint' })).toBeVisible();
});

test('unknown crossings pick up signed hundredths when the gun time arrives @smoke', async ({ page }) => {
  const now = Date.UTC(2026, 11, 5, 12);
  await page.clock.install({ time: now - 1000 });
  await page.clock.pauseAt(now);
  await signInTimer(page);
  let gunTime: number | null = null;
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) =>
    route.fulfill({ json: [{ ...juniorWave, gun_time_ms: gunTime }] }));
  // The device clock is 2 s ahead of the server. Later refreshes keep this offset.
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: now - 2000 }));
  await page.route('**/rest/v1/crossings?*', (route) => route.fulfill({ status: 201 }));
  await page.goto('/time/fixture-wave');

  const unknowns = page.getByRole('region', { name: 'Unknown crossings on this device' });
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(unknowns.getByText('Before the gun time was saved')).toBeVisible();
  await page.clock.runFor(340);
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(unknowns.getByText('Before the gun time was saved')).toHaveCount(2);

  // On the calibrated clock the first wheel is 340 ms before the gun and the next is at the gun.
  gunTime = now - 2000 + 340;
  await page.clock.runFor(5_000);
  await expect(unknowns.getByRole('listitem')).toHaveText([/Wave time 0:00:00\.00/, /Wave time -0:00:00\.34/]);
  await expect(unknowns.getByText('Before the gun time was saved')).toHaveCount(0);
  await expect(unknowns.getByRole('button', { name: 'Mark crossing 1 at -0:00:00.34 as unresolved sprint' })).toBeVisible();
  await expect(unknowns.getByRole('button', { name: 'Mark crossing 2 at 0:00:00.00 as unresolved sprint' })).toBeVisible();
});

test('a sprint correction the server did not refuse stays queued for retry', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const writes: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/crossings?*', (route) => {
    const row = route.request().postDataJSON();
    writes.push(row);
    if (row.unresolved_sprint) {
      return route.fulfill({ status: 400, json: { code: '42501', message: 'Timing write refused' } });
    }
    return route.fulfill({ status: 201 });
  });
  await page.goto('/time/fixture-wave');
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();

  await context.setOffline(true);
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await page.getByRole('button', { name: 'Mark crossing 1 as unresolved sprint' }).click();
  await expect(capture.getByRole('status')).toHaveText('Sprint correction saved on this device.');
  await expect(page.getByText('Unresolved sprint', { exact: true })).toBeVisible();
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('Timing sync paused.')).toBeVisible();
  await expect(page.getByText('Sprint correction refused. Ask the official to review this crossing.')).toHaveCount(0);
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  expect(writes.filter((row) => row.unresolved_sprint)).toMatchObject([{
    crossing_id: writes[0].crossing_id,
    crossed_at_ms: writes[0].crossed_at_ms,
    clock_offset_ms: writes[0].clock_offset_ms,
    version: 2,
  }]);

  await page.getByRole('button', { name: 'Retry sync' }).click();
  await expect.poll(() => writes.filter((row) => row.unresolved_sprint).length).toBe(2);
  await expect(page.getByText('Timing sync paused.')).toBeVisible();
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await expect(page.getByText('Sprint correction refused. Ask the official to review this crossing.')).toHaveCount(0);
});

test.describe('touch keypad', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });

  test('edits a bib by touch and records it offline, then marks with a physical key @smoke', async ({ page, context }) => {
    await signInTimer(page);
    await stubTiming(page, [juniorWave], Date.now());
    await page.goto('/time/fixture-wave');
    await expect(page.getByText('0 waiting to sync')).toBeVisible();
    await context.setOffline(true);

    const capture = page.getByRole('region', { name: 'Record a crossing' });
    const input = capture.getByRole('textbox', { name: 'Bib number' });
    await expect(input).toHaveAttribute('inputmode', 'none');
    const keypad = capture.getByRole('group', { name: 'Bib keypad' });
    const backspace = keypad.getByRole('button', { name: 'Backspace', exact: true });
    const record = keypad.getByRole('button', { name: 'Record bib' });
    await expect(keypad.getByRole('button')).toHaveCount(12);
    await expect(backspace).toBeDisabled();
    await expect(record).toBeDisabled();
    for (const key of await keypad.getByRole('button').all()) {
      const target = await key.boundingBox();
      expect(target?.height).toBeGreaterThanOrEqual(56);
      expect(target?.width).toBeGreaterThanOrEqual(56);
    }
    for (const digit of ['1', '0', '9']) {
      await keypad.getByRole('button', { name: digit, exact: true }).tap();
    }
    await backspace.tap();
    await keypad.getByRole('button', { name: '1', exact: true }).tap();
    await expect(input).toHaveValue('101');
    await expect(input).toBeFocused();
    await expect(page.getByText('0 waiting to sync')).toBeVisible();
    await record.tap();

    await expect(capture.getByRole('status')).toHaveText('Bib 101 saved on this device.');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');

    await keypad.getByRole('button', { name: '3', exact: true }).tap();
    await page.keyboard.press('2');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('4');
    await expect(input).toHaveValue('34');
    await page.keyboard.press('Enter');
    await expect(capture.getByRole('status')).toHaveText('Bib 34 saved on this device.');

    await keypad.getByRole('button', { name: '9', exact: true }).tap();
    await page.keyboard.press('m');
    await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
    await expect(page.getByText('3 waiting to sync')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem'))
      .toHaveText(['Unknown rider', 'Bib 34', 'Bib 101']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
});

test('Shift+M marks an unknown rider instead of the typed bib, and a held or shortcut M does not mark again', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const input = capture.getByRole('textbox', { name: 'Bib number' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);

  await input.fill('42');
  await input.press('Shift+KeyM');
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
  await expect(input).toHaveValue('');
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem'))
    .toHaveText(['Unknown rider']);

  await input.evaluate((element) => {
    for (const init of [
      { key: 'm', repeat: true },
      { key: 'M', repeat: true, shiftKey: true },
      { key: 'm', ctrlKey: true },
      { key: 'm', metaKey: true },
      { key: 'm', altKey: true },
    ]) {
      element.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
    }
  });

  // A mistaken capture is an IndexedDB write. Keep polling until one would have landed.
  const deadline = Date.now() + 300;
  await expect.poll(async () => {
    const rows = await queuedPayloads(page);
    if (rows.length !== 1 || rows[0]?.bib !== null) return 'extra';
    return Date.now() < deadline ? 'waiting' : 'stable';
  }).toBe('stable');
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem'))
    .toHaveText(['Unknown rider']);
});

test('a keyboard press on a keypad key edits the bib and leaves focus on that key', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const input = capture.getByRole('textbox', { name: 'Bib number' });
  const keypad = capture.getByRole('group', { name: 'Bib keypad' });
  const one = keypad.getByRole('button', { name: '1', exact: true });
  const zero = keypad.getByRole('button', { name: '0', exact: true });
  const backspace = keypad.getByRole('button', { name: 'Backspace', exact: true });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);

  await one.press('Enter');
  await expect(input).toHaveValue('1');
  await expect(one).toBeFocused();
  await page.keyboard.press('5');
  await expect(input).toHaveValue('1');
  await expect(one).toBeFocused();

  await zero.press('Enter');
  await expect(input).toHaveValue('10');
  await expect(zero).toBeFocused();

  await backspace.press('Enter');
  await expect(input).toHaveValue('1');
  await expect(backspace).toBeFocused();
  await expect(capture.getByRole('status')).toHaveText('');

  await page.keyboard.press('m');
  // A mistaken Mark is an IndexedDB write. Keep polling until one would have landed.
  const deadline = Date.now() + 300;
  await expect.poll(async () => {
    const rows = await queuedPayloads(page);
    if (rows.length !== 0) return 'extra';
    return Date.now() < deadline ? 'waiting' : 'stable';
  }).toBe('stable');
  await expect(input).toHaveValue('1');
  await expect(backspace).toBeFocused();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveCount(0);
});

test('offline Undo queues a revision, then reports a freeze refusal without stopping later writes @smoke', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  const sent: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/crossings?*', async (route) => {
    const row = route.request().postDataJSON();
    sent.push(row);
    if (row.deleted) {
      await route.fulfill({ status: 400, json: { code: 'P0011', message: 'The crossing could not be undone' } });
    } else {
      await route.fulfill({ status: 201 });
    }
  });

  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const input = capture.getByRole('textbox', { name: 'Bib number' });
  const undo = capture.getByRole('button', { name: 'Undo last crossing' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(undo).toBeDisabled();
  await context.setOffline(true);
  await input.fill('101');
  await input.press('Enter');
  await expect(undo).toBeEnabled();
  await page.keyboard.press('Control+KeyZ');
  await expect(capture.getByRole('status')).toHaveText('Undo saved on this device.');
  await expect(undo).toBeDisabled();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' })).toHaveCount(0);
  await expect(page.getByText('2 waiting to sync')).toBeVisible();

  await input.fill('102');
  await input.press('Enter');
  await expect(page.getByText('3 waiting to sync')).toBeVisible();
  expect(sent).toHaveLength(0);
  await context.setOffline(false);
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect(capture.getByRole('alert')).toContainText('The server refused an Undo');
  expect(sent).toMatchObject([
    { bib: 101, version: 1, device_seq: 1 },
    { bib: 101, version: 2, deleted: true, crossing_id: sent[0].crossing_id, crossed_at_ms: sent[0].crossed_at_ms },
    { bib: 102, version: 1, device_seq: 2 },
  ]);
  expect(sent[1]).not.toHaveProperty('device_seq');
  await page.reload();
  await expect(capture.getByRole('alert')).toContainText('The server refused an Undo');
});

test('the Undo control expires on an idle timing screen', async ({ page, context }) => {
  await page.clock.install({ time: new Date() });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const undo = capture.getByRole('button', { name: 'Undo last crossing' });
  await capture.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(undo).toBeEnabled();

  await page.clock.fastForward(10_000);
  await expect(undo).toBeDisabled();
  await page.keyboard.press('Control+KeyZ');
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  expect(await queuedPayloads(page)).toMatchObject([{ version: 1, deleted: false }]);
});

test('a bib in progress ignores the Undo shortcut, and Cmd+Z drops only the latest crossing', async ({ page, context }) => {
  await signInTimer(page);
  await stubTiming(page, [juniorWave], Date.now());
  await page.goto('/time/fixture-wave');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const input = capture.getByRole('textbox', { name: 'Bib number' });
  const undo = capture.getByRole('button', { name: 'Undo last crossing' });
  const recent = page.getByRole('list', { name: 'Recent queued crossings' });
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await context.setOffline(true);

  await input.fill('101');
  await input.press('Enter');
  await capture.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
  await expect(undo).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Mark crossing 2 as unresolved sprint' })).toBeVisible();
  await expect(recent.getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);

  await input.fill('55');
  await page.keyboard.press('Control+KeyZ');
  // A mistaken shortcut is an IndexedDB write. Keep polling until one would have landed.
  const deadline = Date.now() + 300;
  await expect.poll(async () => {
    const rows = await queuedPayloads(page);
    if (rows.some((row) => row.deleted === true)) return 'undone';
    return Date.now() < deadline ? 'waiting' : 'stable';
  }).toBe('stable');
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  await expect(input).toBeFocused();

  await input.fill('');
  await page.keyboard.press('Meta+KeyZ');
  await expect(capture.getByRole('status')).toHaveText('Undo saved on this device.');
  await expect(undo).toBeDisabled();
  await expect(page.getByRole('button', { name: /Mark crossing/ })).toHaveCount(0);
  await expect(recent.getByRole('listitem')).toHaveText(['Bib 101']);
  await expect(page.getByText('3 waiting to sync')).toBeVisible();

  await page.keyboard.press('Control+KeyZ');
  const after = Date.now() + 300;
  await expect.poll(async () => {
    const queued = await queuedPayloads(page);
    if (queued.filter((row) => row.deleted === true).length !== 1) return 'changed';
    return Date.now() < after ? 'waiting' : 'stable';
  }).toBe('stable');
  await expect(recent.getByRole('listitem')).toHaveText(['Bib 101']);
  const rows = await queuedPayloads(page);
  expect(rows).toMatchObject([
    { bib: 101, version: 1, deleted: false, deviceSeq: 1 },
    { bib: null, version: 1, deleted: false, deviceSeq: 2 },
    {
      bib: null, version: 2, deleted: true, crossingId: rows[1].crossingId,
      captureId: rows[1].crossingId, crossedAtMs: rows[1].crossedAtMs,
    },
  ]);
  expect(rows[2]).not.toHaveProperty('deviceSeq');
  expect(rows[0]).not.toHaveProperty('captureId');
});

test('the longest valid bib shows in full on a narrow phone before it is recorded', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signInTimer(page);
  await stubTiming(page, [juniorWave], 0);
  await page.goto('/time/fixture-wave');
  const bib = page.getByRole('region', { name: 'Record a crossing' }).getByRole('textbox', { name: 'Bib number' });
  for (const value of ['7', '2147483647']) {
    await bib.fill(value);
    // The numerals fit the field, so nothing scrolls out of sight.
    expect(await bib.evaluate((field) => field.scrollWidth <= field.clientWidth)).toBe(true);
  }
  // With the phone's text at 200% (a 32 px default, the WCAG 1.4.4 resize target), the longest valid bib still fits.
  await page.addStyleTag({ content: 'html { font-size: 32px; }' });
  await bib.fill('2147483647');
  expect(await bib.evaluate((field) => field.scrollWidth <= field.clientWidth)).toBe(true);
  // Every keypad label fits its key at that size too.
  const keys = page.getByRole('group', { name: 'Bib keypad' }).getByRole('button');
  expect(await keys.evaluateAll((buttons) => buttons
    .filter((button) => button.scrollWidth > button.clientWidth)
    .map((button) => button.getAttribute('aria-label') ?? button.textContent))).toEqual([]);
  // The drawn backspace icon stays inside its key (an SVG can spill out without widening the button).
  const backspace = page.getByRole('button', { name: 'Backspace' });
  expect(await backspace.evaluate((button) => {
    const key = button.getBoundingClientRect();
    const icon = button.querySelector('svg')!.getBoundingClientRect();
    return icon.left >= key.left && icon.right <= key.right;
  })).toBe(true);
  // Recording that bib at this size keeps the page from scrolling sideways, chip and all.
  await expect(page.getByRole('button', { name: 'Record bib' })).toBeEnabled();
  await bib.press('Enter');
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Bib 2147483647']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  // At 200% text (the WCAG 1.4.4 resize target) every digit also stays inside its key.
  expect(await keys.evaluateAll((buttons) => buttons.every((button) => {
    const key = button.getBoundingClientRect();
    const glyphs = [...button.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
    return glyphs.every((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const ink = range.getBoundingClientRect();
      return ink.left >= key.left - 0.5 && ink.right <= key.right + 0.5;
    });
  }))).toBe(true);
  // The capture labels follow the enlarged text: Record bib at the full 32 px (on its own row),
  // digits at double their default size.
  const record = page.getByRole('button', { name: 'Record bib' });
  expect(parseFloat(await record.evaluate((button) => getComputedStyle(button).fontSize))).toBeGreaterThanOrEqual(32);
  const one = page.getByRole('group', { name: 'Bib keypad' }).getByRole('button', { name: '1', exact: true });
  expect(parseFloat(await one.evaluate((button) => getComputedStyle(button).fontSize))).toBeGreaterThanOrEqual(56);
  await page.addStyleTag({ content: 'html { font-size: 16px; }' });
  // A bib padded with leading zeros still shows readable numerals, however long it gets.
  await bib.fill(`${'0'.repeat(40)}7`);
  expect(parseFloat(await bib.evaluate((field) => getComputedStyle(field).fontSize))).toBeGreaterThanOrEqual(28);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
