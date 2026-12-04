// @covers src/app/time/**
// @covers src/client/outbox/**
import { expect, test } from '@playwright/test';

test('offline captures stay queued when the timer reopens the screen after reconnecting', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated' };
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    }));
  });
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{
      race_id: 'fixture-wave', device_id: 'fixture-device', event_name: 'Fixture Criterium',
      wave_name: 'Junior wave', active_from_ms: 0,
    }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.goto('/time');
  await page.getByRole('link', { name: 'Fixture Criterium · Junior wave' }).click();
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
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
  await expect(page.getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByText('2 waiting to sync')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);
});
