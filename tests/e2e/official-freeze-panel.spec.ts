// @covers src/app/time/**/review/**
import { expect, test } from '@playwright/test';

test('an official reviews the current input and replays the frozen synthetic finish', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{ discipline: 'criterium', gun_time_ms: 1000, lap_confirmation: 'current',
      device_evidence: [], wave_bibs: [101, 102, 103], crossings: [] }],
  }));
  const order = [101, 102, 103];
  const results = order.map((bib, i) => ({
    bib, place: i + 1, status: 'OK', elapsedMs: i === 1 ? null : (i + 2) * 1_000,
  }));
  const revision = 'a'.repeat(64);
  let snapshots = 0;
  let replays = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-access-token');
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ reviewedInput: revision });
      snapshots += 1;
      return route.fulfill({ status: 201, json: { status: 'frozen', snapshotSeq: snapshots, deviceEvidenceComplete: false, results } });
    }

    if (new URL(route.request().url()).searchParams.get('snapshot') === '1') {
      replays += 1;
      return route.fulfill({ json: { status: 'replayed', snapshotSeq: 1, results } });
    }
    return route.fulfill({ json: {
      status: 'preview', revision, results, snapshotSeq: snapshots,
      readiness: { freezeBlockers: ['rider_results'] },
    } });
  });

  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Review results' }).click();
  await expect(page.getByRole('list', { name: 'Results to review' }).getByRole('listitem')).toHaveCount(3);
  await page.getByRole('button', { name: 'Confirm reviewed results and freeze' }).click();

  const expected = ['Place 1 · Bib 101 · 2.000 s', 'Place 2 · Bib 102 · No measured time', 'Place 3 · Bib 103 · 4.000 s'];
  await expect(page.getByText('Snapshot 1 saved. Device evidence is incomplete.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Frozen results' }).getByRole('listitem')).toHaveText(expected);

  expect(replays).toBe(0);
  await page.reload();
  await page.getByRole('button', { name: 'Review results' }).click();
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  await expect(page.getByRole('list', { name: 'Frozen results' }).getByRole('listitem')).toHaveText(expected);
  expect(snapshots).toBe(1);
  expect(replays).toBe(1);
});
