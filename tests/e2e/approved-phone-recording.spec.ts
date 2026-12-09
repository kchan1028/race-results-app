// @covers src/app/time/timing-console.tsx
// @covers src/app/time/capture-form.tsx
// @covers src/app/time/end-wave-control.tsx
import { expect, test, type Page } from '@playwright/test';

function signIn(page: Page, id: string) {
  return page.addInitScript((userId) => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: userId, aud: 'authenticated', email: 'official@example.test' },
  })), id);
}

/** Device ids of the writes waiting in this browser's timing outbox. */
function queuedDevices(page: Page) {
  return queuedWrites(page).then((rows) => rows.map((row) => row.deviceId));
}

/** Kinds of device reports waiting in this browser's timing outbox. */
function queuedReportKinds(page: Page) {
  return queuedWrites(page).then((rows) => rows.map((row) => row.reportKind));
}

function queuedWrites(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      const rows = await new Promise<Array<{ kind: string; payload: { deviceId?: string; kind?: string } }>>((resolve, reject) => {
        const request = database.transaction('writes', 'readonly').objectStore('writes').getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      return rows.map((row) => ({
        deviceId: row.payload.deviceId,
        reportKind: row.kind === 'device_wave_event' ? row.payload.kind : row.kind,
      }));
    } finally {
      database.close();
    }
  });
}

async function stubReplacement(page: Page, deviceId: string, role: string | null = 'replacement') {
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{
      race_id: 'wave-a', device_id: deviceId, event_name: 'Fixture Omnium',
      wave_name: 'Wave A', active_from_ms: 0, ...(role ? { role } : {}),
    }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
}

test('the approved replacement phone records crossings under its own id @smoke', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => localStorage.setItem('race-results-device-id', id), phone);
  await stubReplacement(page, phone);
  await page.goto('/time/wave-a');
  await expect(page.getByText('This phone is the approved timer for this wave.')).toBeVisible();
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('7');
  // The queue opens asynchronously; Enter records only once Record bib is ready.
  await expect(capture.getByRole('button', { name: 'Record bib' })).toBeEnabled();
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('Bib 7 saved on this device.');
  expect(await queuedDevices(page)).toEqual([phone]);
});

test('an id removed in this tab refuses a crossing before the screen updates', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => {
    localStorage.setItem('race-results-device-id', id);
    // The browser's own method: a removal through it reaches no listener in this tab.
    (window as Window & { rawRemove?: Storage['removeItem'] }).rawRemove = Storage.prototype.removeItem;
  }, phone);
  await stubReplacement(page, phone);
  await page.goto('/time/wave-a');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('7');
  // The queue opens asynchronously; Enter records only once Record bib is ready.
  await expect(capture.getByRole('button', { name: 'Record bib' })).toBeEnabled();
  await page.evaluate(() => {
    (window as Window & { rawRemove?: Storage['removeItem'] }).rawRemove!.call(localStorage, 'race-results-device-id');
  });
  await bib.press('Enter');
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  expect(await queuedDevices(page)).toEqual([]);
});

test('a saved assignment without a role records nothing until a list confirms the phone', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await stubReplacement(page, '10000000-0000-4000-8000-000000000001', null);
  await page.goto('/time/wave-a');
  await expect(page.getByRole('status').filter({ hasText: 'Reconnect to confirm which phone may record.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
});

test('with no assignment, the console points to this phone’s id', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.goto('/time');
  await expect(page.getByRole('link', { name: 'Show this phone’s id' })).toHaveAttribute('href', '/time/pair');
});

test('a different phone does not record on the replacement and still syncs its queue', async ({ page }) => {
  const storedPhone = '30000000-0000-4000-8000-000000000003';
  const approvedPhone = '20000000-0000-4000-8000-000000000002';
  const queuedPhone = '10000000-0000-4000-8000-000000000001';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => localStorage.setItem('race-results-device-id', id), storedPhone);
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{
      race_id: 'wave-a', device_id: approvedPhone, event_name: 'Fixture Omnium',
      wave_name: 'Wave A', active_from_ms: 0, role: 'replacement',
    }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  const posted: string[] = [];
  await page.route('**/rest/v1/crossings?*', async (route) => {
    posted.push(route.request().postDataJSON().device_id);
    await route.fulfill({ status: 201 });
  });
  await page.goto('/time/wave-a');
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  await expect(page.getByText('Crossings already queued here can still sync.')).toBeVisible();
  await expect(page.getByText(/waiting to sync/)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hold to end wave' })).toHaveCount(0);
  await page.evaluate(async (deviceId) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('race-results-timing-outbox');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('writes', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.objectStore('writes').add({
        clientId: 'queued-on-the-old-phone',
        raceId: 'wave-a',
        kind: 'crossing',
        payload: {
          deviceId, operatorId: 'fixture-official', source: 'manual', version: 1, bib: 4,
        },
      });
    });
    database.close();
  }, queuedPhone);
  await page.reload();
  await expect.poll(() => posted).toEqual([queuedPhone]);
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
});


test('removing the saved phone id stops a replacement capture', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => localStorage.setItem('race-results-device-id', id), phone);
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{
      race_id: 'wave-a', device_id: phone, event_name: 'Fixture Omnium',
      wave_name: 'Wave A', active_from_ms: 0, role: 'replacement',
    }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.goto('/time/wave-a');
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await expect(page.getByText('This phone is the approved timer for this wave.')).toBeVisible();
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('7');
  // The queue opens asynchronously; Enter records only once Record bib is ready.
  await expect(capture.getByRole('button', { name: 'Record bib' })).toBeEnabled();
  await page.evaluate(() => localStorage.removeItem('race-results-device-id'));
  await expect(page.getByText('This phone is the approved timer for this wave.')).toHaveCount(0);
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  await expect(capture).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hold to end wave' })).toHaveCount(0);
  await page.evaluate((id) => localStorage.setItem('race-results-device-id', id), phone);
  await expect(capture).toBeVisible();
  await expect(capture.getByRole('textbox', { name: 'Bib number' })).toHaveValue('');
  await page.evaluate(() => {
    const authKey = 'sb-127-auth-token';
    const auth = localStorage.getItem(authKey);
    localStorage.clear();
    if (auth) localStorage.setItem(authKey, auth);
  });
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  await expect(capture).toHaveCount(0);
});


test('the same phone can time a later wave after an earlier one closes', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  const other = '10000000-0000-4000-8000-000000000001';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => localStorage.setItem('race-results-device-id', id), phone);
  let step = 0;
  const waves = [
    [{ race_id: 'wave-a', device_id: phone, event_name: 'Fixture Omnium', wave_name: 'Wave A', active_from_ms: 0, role: 'replacement' }],
    [{ race_id: 'wave-b', device_id: other, event_name: 'Fixture Omnium', wave_name: 'Wave B', active_from_ms: 0, role: 'replacement' }],
    [{ race_id: 'wave-b', device_id: phone, event_name: 'Fixture Omnium', wave_name: 'Wave B', active_from_ms: 0, role: 'replacement' }],
  ];
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: waves[step] }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
  await page.goto('/time/wave-b');
  await expect(page.getByRole('link', { name: /Wave A/ })).toBeVisible();
  step = 1;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  step = 2;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { level: 1, name: 'Wave B' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toBeVisible();
});

test('a blocked phone id store still opens an existing timing assignment', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'race-results-device-id') throw new DOMException('denied', 'SecurityError');
      return read.call(this, key);
    };
  });
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{
      race_id: 'wave-a', device_id: '10000000-0000-4000-8000-000000000001',
      event_name: 'Fixture Omnium', wave_name: 'Wave A', active_from_ms: 0, role: 'primary',
    }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
  await page.goto('/time/wave-a');
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toBeVisible();
  await expect(page.getByText('This phone is the approved timer for this wave.')).toHaveCount(0);
  await expect(page.getByText('This replacement is approved for a different phone.')).toHaveCount(0);
});

test('the wave list marks only the replacement approved for this phone', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  const other = '10000000-0000-4000-8000-000000000001';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => localStorage.setItem('race-results-device-id', id), phone);
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [
      {
        race_id: 'wave-a', device_id: phone, event_name: 'Fixture Omnium',
        wave_name: 'Wave A', active_from_ms: 0, role: 'replacement',
      },
      {
        race_id: 'wave-b', device_id: other, event_name: 'Fixture Omnium',
        wave_name: 'Wave B', active_from_ms: 0, role: 'replacement',
      },
      {
        race_id: 'wave-c', device_id: phone, event_name: 'Fixture Omnium',
        wave_name: 'Wave C', active_from_ms: 0, role: 'primary',
      },
    ],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.goto('/time');
  const thisPhone = page.getByRole('link', { name: 'Fixture Omnium · Wave A · This phone', exact: true });
  await expect(thisPhone).toHaveAttribute('href', '/time/wave-a');
  await expect(page.getByRole('link', { name: /This phone/ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Fixture Omnium · Wave B', exact: true })).toHaveAttribute('href', '/time/wave-b');
  await expect(page.getByRole('link', { name: 'Fixture Omnium · Wave C', exact: true })).toHaveAttribute('href', '/time/wave-c');
  await page.evaluate(() => localStorage.removeItem('race-results-device-id'));
  await expect(page.getByRole('link', { name: 'Fixture Omnium · Wave A', exact: true })).toHaveAttribute('href', '/time/wave-a');
  await expect(page.getByRole('link', { name: /This phone/ })).toHaveCount(0);
});

test('the approved replacement can end and reopen its wave @smoke', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => localStorage.setItem('race-results-device-id', id), phone);
  await stubReplacement(page, phone);
  await page.route('**/rest/v1/device_wave_events?*', (route) => route.abort('connectionreset'));
  await page.goto('/time/wave-a');
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  await expect(end).toBeEnabled();
  // A click with no pointer detail ends the wave without the one-second hold.
  await end.evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByText('Wave ended. Recorded 0 crossings.')).toBeVisible();
  await expect(page.getByText('Device report waiting to sync.')).toBeVisible();
  expect(await queuedReportKinds(page)).toEqual(['end']);
  expect(await queuedDevices(page)).toEqual([phone]);
  await page.getByRole('button', { name: 'Reopen wave' }).click();
  await expect(end).toBeEnabled();
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
  expect(await queuedReportKinds(page)).toEqual(['end', 'resume']);
});

test('an id removed in this tab refuses ending and reopening before the screen updates', async ({ page }) => {
  const phone = '20000000-0000-4000-8000-000000000002';
  await signIn(page, 'fixture-official');
  await page.addInitScript((id) => {
    localStorage.setItem('race-results-device-id', id);
    // The browser's own method: a removal through it reaches no listener in this tab.
    (window as Window & { rawRemove?: Storage['removeItem'] }).rawRemove = Storage.prototype.removeItem;
  }, phone);
  await stubReplacement(page, phone);
  await page.route('**/rest/v1/device_wave_events?*', (route) => route.abort('connectionreset'));
  await page.goto('/time/wave-a');
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  await expect(end).toBeEnabled();
  await end.evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByRole('button', { name: 'Reopen wave' })).toBeEnabled();
  await page.evaluate(() => {
    (window as Window & { rawRemove?: Storage['removeItem'] }).rawRemove!.call(localStorage, 'race-results-device-id');
  });
  const reopen = page.getByRole('button', { name: 'Reopen wave' });
  await expect(reopen).toBeEnabled();
  await reopen.click();
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen wave' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hold to end wave' })).toHaveCount(0);
  expect(await queuedReportKinds(page)).toEqual(['end']);

  // The refused reopen left the wave ended, so this phone can reopen it once the id returns.
  await page.evaluate((id) => localStorage.setItem('race-results-device-id', id), phone);
  await expect(page.getByRole('button', { name: 'Reopen wave' })).toBeEnabled();
  await page.getByRole('button', { name: 'Reopen wave' }).click();
  await expect(end).toBeEnabled();
  await page.evaluate(() => {
    (window as Window & { rawRemove?: Storage['removeItem'] }).rawRemove!.call(localStorage, 'race-results-device-id');
  });
  await expect(end).toBeEnabled();
  await end.evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByText('This replacement is approved for a different phone.')).toBeVisible();
  await expect(page.getByText(/Wave ended/)).toHaveCount(0);
  expect(await queuedReportKinds(page)).toEqual(['end', 'resume']);
});

