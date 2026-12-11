// @covers src/app/start/**
// @covers supabase/migrations/20261205122000_starter_phone_capture.sql
import { expect, test, type Page } from '@playwright/test';

async function sharedRadius(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.borderRadius = getComputedStyle(document.documentElement).getPropertyValue('--radius');
    document.body.append(probe);
    const radius = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    return radius;
  });
}

test('a starter’s tap uses the calibrated clock and retries the same timestamp @smoke', async ({ page }) => {
  const now = Date.UTC(2030, 3, 7, 17);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-starter', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/list_my_starter_waves', (route) => route.fulfill({
    json: [
      { race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07', wave_name: 'Wave A', started: false },
      { race_id: 'wave-b', event_name: 'Fixture Omnium', event_date: '2030-04-07', wave_name: 'Wave B', started: true },
    ],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: now - 500 }));
  const writes: unknown[] = [];
  await page.route('**/rest/v1/rpc/record_race_start', (route) => {
    writes.push(route.request().postDataJSON());
    return writes.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: 1 });
  });

  await page.goto('/start');
  const select = page.getByLabel('Wave', { exact: true });
  const record = page.getByRole('button', { name: 'Record gun time' });
  // The wave field uses the shared corner radius, not a separate 0.5rem.
  const radius = await sharedRadius(page);
  await expect(select).toHaveCSS('border-top-left-radius', radius);
  await expect(select).toHaveCSS('border-bottom-right-radius', radius);
  await expect(record).toBeDisabled();
  await select.selectOption('wave-b');
  await expect(record).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText('Gun time already saved.');
  await select.selectOption('wave-a');
  await expect(select).toHaveAccessibleDescription('Fixture Omnium · Wave A · 2030-04-07');
  await expect(record).toBeEnabled();
  expect((await record.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  await page.clock.setFixedTime(now + 2500);
  await record.click();
  await expect(page.getByRole('status')).toHaveText(/Couldn’t confirm the save/);
  await expect(select).toBeDisabled();

  await page.clock.setFixedTime(now + 4000);
  await page.getByRole('button', { name: 'Retry saving gun time' }).click();
  await expect(page.getByRole('status')).toHaveText('Gun time saved.');
  await expect(record).toBeDisabled();
  const expected = { wave_id: 'wave-a', expected_version: 0, gun_time_ms: now + 2000, start_source: 'starter_phone' };
  expect(writes).toEqual([expected, expected]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the starter screen requires staff sign-in', async ({ page }) => {
  await page.goto('/start');
  await expect(page.getByRole('link', { name: 'Sign in to start a wave' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('button', { name: 'Record gun time' })).toHaveCount(0);
});
