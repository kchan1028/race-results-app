// @covers src/app/time/**/review/**
import { expect, test } from '@playwright/test';

test('an official checks wave evidence and places a rider without a time', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));

  const waveId = 'fixture-wave';
  const crossing = (bib: number, time: number | null, anchor: string | null = null) => ({
    race_id: waveId, crossing_id: `fixture-${bib}`, version: 1, bib,
    state: 'accepted', deleted: false, captured_at_ms: time ?? 10_000,
    crossed_at_ms: time, insert_before_crossing_id: anchor,
  });
  const crossings = [{ ...crossing(103, 750), crossing_id: 'fixture-103-earlier' },
    crossing(101, 1_000), crossing(103, 2_000)];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{
      discipline: 'criterium', gun_time_ms: 0, lap_confirmation: 'missing',
      device_evidence: [{ device_id: 'fixture-device', status: 'missing' }],
      wave_bibs: [101, 102, 103], crossings,
    }],
  }));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({
      wave_id: waveId, rider_bib: 102, anchor_id: 'fixture-103', anchor_version: 1, evidence: 'video',
    });
    crossings.push(crossing(102, null, 'fixture-103'));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101', 'Bib 103']);
  await expect(page.getByText('0 of 1 device reports matched')).toBeVisible();
  await expect(page.getByText('Lap confirmation: missing')).toBeVisible();
  await page.getByLabel('Rider bib').fill('102');
  const anchor = page.getByLabel('Place before');
  await expect(anchor.getByRole('option', { name: 'Bib 103 · Crossing 1 · 0.750 s' })).toHaveCount(1);
  await anchor.selectOption({ label: 'Bib 103 · Crossing 3 · 2.000 s' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Bib 102 placed without a measured time.');
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101', 'Bib 102 · No measured time', 'Bib 103']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
