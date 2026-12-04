// @covers src/app/time/end-wave-control.tsx
// @covers src/client/outbox/index.ts
import { expect, test } from '@playwright/test';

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
