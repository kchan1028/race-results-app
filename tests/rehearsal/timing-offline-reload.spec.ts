// @covers src/app/time/**
// @covers src/client/outbox/**
// @covers public/timing-offline.js
import { expect, test } from '@playwright/test';

test('a timer reloads a prepared wave offline and continues capturing', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    if (localStorage.getItem('sb-127-auth-token')) return;
    const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated' };
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    }));
  });
  const gunTimeMs = Date.now() - 60_000;
  let offline = false;
  let assignmentsUnavailable = false;
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => {
    if (offline) return route.abort();
    if (assignmentsUnavailable) return route.fulfill({ status: 503, json: { message: 'unavailable' } });
    return route.fulfill({
      json: [{
        race_id: 'fixture-wave', device_id: 'fixture-device', event_name: 'Fixture Criterium',
        wave_name: 'Junior wave', active_from_ms: 0, gun_time_ms: gunTimeMs, role: 'primary',
      }],
    });
  });
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => offline ? route.abort() : route.fulfill({ json: Date.now() }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort());
  await page.goto('/time');
  await page.getByRole('link', { name: 'Fixture Criterium · Junior wave' }).click();
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
  await expect(page.getByText('0 waiting to sync')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const controller = navigator.serviceWorker.controller;
    return !!controller && !!(await caches.match(window.location.href));
  })).toBe(true);
  offline = true;
  await context.setOffline(true);
  assignmentsUnavailable = true;
  const failedRefresh = page.waitForResponse((response) =>
    response.url().endsWith('/rpc/list_my_timing_assignments') && response.status() === 503);
  offline = false;
  await context.setOffline(false);
  await (await failedRefresh).finished();
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();

  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('101');
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('Bib 101 saved on this device.');
  await page.getByRole('button', { name: 'Unknown rider' }).click();
  await expect(capture.getByRole('status')).toHaveText('Unknown rider saved on this device.');
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  offline = true;
  await context.setOffline(true);
  await expect(bib).toBeFocused();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.reload();
  await expect(page.getByText(/^Wave time/)).toHaveText(/^Wave time \d+:\d{2}:\d{2}$/);
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);
  await bib.fill('103');
  await bib.press('Enter');
  await expect(capture.getByRole('status')).toHaveText('Bib 103 saved on this device.');
  await expect(page.getByText('3 waiting to sync')).toBeVisible();

  // A different signed-in account on the same phone cannot open this cached assignment.
  await page.evaluate(() => {
    const key = 'sb-127-auth-token';
    const oldSession = JSON.parse(localStorage.getItem(key)!);
    oldSession.user.id = '00000000-0000-4000-8000-000000000002';
    localStorage.setItem(key, JSON.stringify(oldSession));
  });
  await page.reload();
  await expect(page.getByText('Couldn’t load timing assignments. Reconnect and reload.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record a crossing' })).toHaveCount(0);
});
