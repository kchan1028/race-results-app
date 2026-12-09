// @covers src/app/review/**
// @covers src/app/sign-in/sign-in-form.tsx
// @covers supabase/migrations/20261205124000_list_official_review_waves.sql
import { expect, test } from '@playwright/test';

test('staff sign-in links to timing and the official can open an assigned review wave @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated', email: 'official@example.test' },
  })));
  const raceId = 'fixture-review-wave';
  let available = false;
  await page.route('**/rest/v1/rpc/list_my_review_waves', (route) => {
    return !available ? route.fulfill({ status: 400, json: { message: 'Could not list waves' } }) : route.fulfill({
      json: [{
        race_id: raceId,
        wave_name: 'Junior criterium',
        event_name: 'Fixture Omnium Spring Weekend',
        event_date: '2030-04-07',
      }],
    });
  });
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => {
    expect(route.request().postDataJSON()).toEqual({ wave_id: raceId });
    return route.fulfill({
      json: [{ discipline: 'criterium', gun_time_ms: null, lap_confirmation: 'missing', device_evidence: [],
        wave_bibs: [], crossings: [] }],
    });
  });

  await page.goto('/sign-in');
  const tools = page.getByRole('navigation', { name: 'Staff tools' });
  await expect(tools.getByRole('link', { name: 'Start a wave' })).toHaveAttribute('href', '/start');
  await expect(tools.getByRole('link', { name: 'Time a wave' })).toHaveAttribute('href', '/time');
  await expect(tools.getByRole('link', { name: 'Show this phone’s id' })).toHaveAttribute('href', '/time/pair');
  await expect(tools.getByRole('link', { name: 'Approve a replacement phone' })).toHaveAttribute('href', '/review/handoff');
  await tools.getByRole('link', { name: 'Review a wave' }).click();
  await expect(page.getByText('Couldn’t load your review waves.')).toBeVisible();
  available = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: 'Approve a replacement phone' })).toHaveAttribute('href', '/review/handoff');
  const wave = page.getByRole('link', { name: /Junior criterium.*Fixture Omnium Spring Weekend.*2030-04-07/ });
  await expect(wave).toHaveAttribute('href', `/time/${raceId}/review`);
  expect((await wave.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await wave.click();
  await expect(page.getByRole('heading', { name: 'Wave review' })).toBeVisible();
  await expect(page.getByText('No accepted crossings yet.')).toBeVisible();
});

test('the official wave index requires staff sign-in before loading any assignments', async ({ page }) => {
  let requests = 0;
  await page.route('**/rest/v1/rpc/list_my_review_waves', (route) => {
    requests += 1;
    return route.fulfill({ json: [] });
  });
  await page.goto('/review');
  await expect(page.getByRole('link', { name: 'Sign in to review a wave' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('link', { name: 'Approve a replacement phone' })).toHaveCount(0);
  expect(requests).toBe(0);
});
