// @covers src/app/time/timing-console.tsx
// @covers src/app/time/timing-offline.ts
// Session decisions for a prepared timing wave. The production page cache is
// tests/rehearsal/timing-offline-reload.spec.ts; this file runs on the dev server.
import { expect, test, type Page } from '@playwright/test';

const operatorId = '00000000-0000-4000-8000-000000000001';
const otherOperatorId = '00000000-0000-4000-8000-000000000002';
const timingContextKey = 'race-results-open-timing-context';
const authStorageKey = 'sb-127-auth-token';
const email = 'fixture.timer@example.test';

const juniorWave = {
  race_id: 'fixture-wave',
  device_id: 'fixture-device',
  event_name: 'Fixture Criterium',
  wave_name: 'Junior wave',
  active_from_ms: 0,
  role: 'primary',
};

function storedSession(id: string) {
  return {
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id, aud: 'authenticated', email },
  };
}

async function signInTimer(page: Page, id = operatorId) {
  await page.addInitScript(({ key, session }) => {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify(session));
  }, { key: authStorageKey, session: storedSession(id) });
}

async function stubTiming(page: Page) {
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: [juniorWave] }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
}

function assignmentRequests(page: Page) {
  const hits = { count: 0 };
  page.on('request', (request) => {
    if (request.url().includes('/rpc/list_my_timing_assignments') || request.url().includes('/rpc/timing_server_epoch_ms')) {
      hits.count += 1;
    }
  });
  return hits;
}

async function openPreparedWave(page: Page) {
  await signInTimer(page);
  await stubTiming(page);
  await page.goto('/time/fixture-wave');
  await expect(page.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeVisible();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  const offset = page.getByText(/^Clock offset /);
  await expect(offset).toBeVisible();
  return offset;
}

test.beforeEach(async ({ page }) => {
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
});

test('a prepared wave reloads offline and can record another crossing @smoke', async ({ page }) => {
  const hits = assignmentRequests(page);
  const offset = await openPreparedWave(page);
  const offsetText = await offset.innerText();
  const readsAfterPrepare = hits.count;
  expect(readsAfterPrepare).toBeGreaterThan(0);

  // The dev server has no timing-page cache, so the document still loads.
  // The console must treat the browser as offline and use the prepared session.
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeVisible();
  await expect(offset).toHaveText(offsetText);
  expect(hits.count).toBe(readsAfterPrepare);
  await expect(page.getByText('Offline. Captures stay on this device.')).toBeVisible();

  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('101');
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('Bib 101 saved on this device.');
  await expect(page.getByText('1 waiting to sync')).toBeVisible();
  await expect(page.getByRole('main').getByRole('listitem')).toHaveText(['Bib 101']);
  expect(hits.count).toBe(readsAfterPrepare);
});

test('a prepared wave stays open when a refresh cannot load assignments @smoke', async ({ page }) => {
  const offset = await openPreparedWave(page);
  const offsetText = await offset.innerText();

  let aborted = 0;
  await page.unroute('**/rest/v1/rpc/list_my_timing_assignments');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => {
    aborted += 1;
    return route.abort('failed');
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => aborted).toBe(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeVisible();
  await expect(offset).toHaveText(offsetText);
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toBeVisible();

  await page.unroute('**/rest/v1/rpc/list_my_timing_assignments');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    status: 503,
    json: { message: 'unavailable' },
  }));
  const failedReload = page.waitForResponse((response) =>
    response.url().includes('/rpc/list_my_timing_assignments') && response.status() === 503);
  await page.reload();
  await failedReload;
  await expect(page.getByRole('heading', { level: 1, name: 'Junior wave' })).toBeVisible();
  await expect(offset).toHaveText(offsetText);
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toBeVisible();
  await expect(page.getByText('Couldn’t load timing assignments. Reconnect and reload.')).toHaveCount(0);
});

test('a newer assignment response wins and a late one does not replace it', async ({ page }) => {
  await openPreparedWave(page);

  let calls = 0;
  let staleApplied = false;
  let releaseStale = () => {};
  const holdStale = new Promise<void>((resolve) => {
    releaseStale = resolve;
  });
  await page.unroute('**/rest/v1/rpc/list_my_timing_assignments');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', async (route) => {
    calls += 1;
    if (calls === 1) {
      await holdStale;
      await route.fulfill({ json: [{ ...juniorWave, wave_name: 'Stale wave' }] });
      staleApplied = true;
      return;
    }
    await route.fulfill({ json: [{ ...juniorWave, wave_name: 'Restarted wave' }] });
  });

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => calls).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { level: 1, name: 'Restarted wave' })).toBeVisible();
  releaseStale();
  await expect.poll(() => staleApplied).toBe(true);
  await expect(page.getByRole('heading', { level: 1, name: 'Restarted wave' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Stale wave' })).toHaveCount(0);
});

test('another account on this tab cannot open the prepared assignment', async ({ page }) => {
  await openPreparedWave(page);
  await expect.poll(() => page.evaluate((key) => {
    const stored = sessionStorage.getItem(key);
    return stored ? JSON.parse(stored).owner : null;
  }, timingContextKey)).toBe(operatorId);

  await page.evaluate(({ key, id }) => {
    const session = JSON.parse(localStorage.getItem(key)!);
    session.user.id = id;
    localStorage.setItem(key, JSON.stringify(session));
  }, { key: authStorageKey, id: otherOperatorId });
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
  });
  await page.reload();
  await expect(page.getByText('Couldn’t load timing assignments. Reconnect and reload.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Junior wave' })).toHaveCount(0);
  expect(await page.evaluate((key) => {
    const stored = sessionStorage.getItem(key);
    return stored ? JSON.parse(stored).owner : null;
  }, timingContextKey)).toBe(operatorId);
});

test('signing out of another tab drops the prepared timing for this tab', async ({ page, context }) => {
  await openPreparedWave(page);
  await expect.poll(() => page.evaluate((key) => sessionStorage.getItem(key), timingContextKey)).not.toBeNull();

  await context.route('http://127.0.0.1:54399/auth/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/user')) await route.fulfill({ json: storedSession(operatorId).user });
    else if (path.endsWith('/logout')) await route.fulfill({ status: 204 });
    else await route.fulfill({ status: 404, json: {} });
  });

  const other = await context.newPage();
  await other.goto('/sign-in');
  await expect(other.getByText(`Signed in as ${email}`)).toBeVisible();
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.getByRole('status')).toHaveText('You’re signed out.');

  await expect(page.getByRole('link', { name: 'Sign in to time a wave' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
  await expect.poll(() => page.evaluate((key) => sessionStorage.getItem(key), timingContextKey)).toBeNull();

  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
  });
  await page.reload();
  await expect(page.getByText('Couldn’t load timing assignments. Reconnect and reload.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
});
