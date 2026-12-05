// @covers src/app/time/**/review/official-results-panel.tsx
import { expect, test } from '@playwright/test';

test('an official previews tab-separated results and retries the same comparison load', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{ discipline: 'criterium', gun_time_ms: 1000, lap_confirmation: 'current',
      device_evidence: [], wave_bibs: [101, 102], crossings: [] }],
  }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({
    json: new URL(route.request().url()).searchParams.has('snapshot')
      ? { status: 'replayed', results: [], snapshotSeq: 1 }
      : { status: 'preview', results: [], readiness: { freezeBlockers: ['rider_results'] }, snapshotSeq: 1 },
  }));
  const loadIds: string[] = [];
  await page.route('**/api/waves/fixture-wave/official-results', (route) => {
    const input = route.request().postDataJSON();
    expect(input.snapshotSeq).toBe(1);
    expect(input.rows).toMatchObject([
      { bib: 101, status: 'OK', place: 1, elapsed_ms: 2000, finish: 'solo' },
      { bib: 102, status: 'DNF', place: null, elapsed_ms: null },
    ]);
    loadIds.push(input.loadId);
    if (loadIds.length === 1) return route.abort('connectionreset');
    return route.fulfill({ status: 201, json: { status: 'compared', report: {
      verdict: 'FAIL', differences: [{ bib: 102, field: 'status', shadow: 'OK', official: 'DNF' }],
    } } });
  });

  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Review results' }).click();
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  const input = page.getByLabel('Official results for snapshot 1');
  await input.fill('101\tOK\t1\t0\t2000\tsolo\n101\tDNF');
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await expect(page.getByText('Row 2. Enter a unique bib.')).toBeVisible();
  await input.fill('101\tOK\t1\t0\t2000\tsolo\n102\tDNF');
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  const preview = page.getByRole('list', { name: 'Official rows to compare' }).getByRole('listitem');
  await expect(preview).toHaveText(['Bib 101 · OK · Place 1 · Laps down 0 · Elapsed 2000 ms · Solo finish', 'Bib 102 · DNF']);

  const load = page.getByRole('button', { name: 'Load and compare' });
  await load.click();
  await expect(page.getByText('Couldn’t confirm the comparison. Retry with the same reviewed rows.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await load.click();
  await expect(page.getByRole('heading', { name: 'Verdict FAIL' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Differences' })).toContainText('Bib 102');
  expect(loadIds).toHaveLength(2);
  expect(loadIds[0]).toMatch(/^[0-9a-f-]{36}$/i);
  expect(loadIds[0]).toBe(loadIds[1]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
