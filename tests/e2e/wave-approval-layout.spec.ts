// @covers src/app/time/**/review/**
import { expect, test, type Page } from '@playwright/test';

const wave = 'layout-wave';
const crossing = (id: string, bib: number | null, at: number) => ({
  race_id: wave, crossing_id: id, version: 1, bib, state: 'accepted', deleted: false,
  captured_at_ms: at, crossed_at_ms: at, insert_before_crossing_id: null,
});

function fold(page: Page, name: string) {
  return page.locator('details', { has: page.locator(':scope > summary').getByRole('heading', { name, exact: true }) });
}

async function openReview(page: Page, crossings: () => ReturnType<typeof crossing>[], gunTimeMs: number | null = 1_000) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({ json: [{
    discipline: 'road', gun_time_ms: gunTimeMs, device_evidence: [{ device_id: 'fixture-phone', status: 'missing' }],
    wave_bibs: [101, 102], crossings: crossings(),
  }] }));
  await page.route(`**/api/waves/${wave}/freeze*`, (route) => route.fulfill({ json: {
    status: 'preview', reviewState: { gunTimeVersion: 0, crossingVersions: crossings().length }, revision: 'a'.repeat(64), snapshotSeq: 0,
    results: [{ bib: 101, place: 1, status: 'OK', elapsedMs: 2_000 }],
    readiness: { freezeBlockers: ['rider_results'], liveDeviceEvidenceComplete: false },
  } }));
  await page.goto(`/time/${wave}/review`);
}

test('a clean wave shows its results and Approve first, with fixes and checks folded away @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openReview(page, () => [crossing('a', 101, 3_000)]);
  const approve = page.getByRole('button', { name: 'Approve results' });
  await expect(approve).toBeVisible();
  for (const name of ['Fix something', 'More checks']) {
    const item = fold(page, name);
    await expect(item).not.toHaveAttribute('open');
    expect((await approve.boundingBox())!.y).toBeLessThan((await item.boundingBox())!.y);
    expect(await item.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe('1px');
    expect(await item.locator('h2').evaluate((node) => getComputedStyle(node).marginTop)).toBe('0px');
  }
  // A missing device report is still mentioned without opening anything.
  await expect(page.getByText('Device reports are incomplete. This doesn’t block approval; see More checks.')).toBeVisible();

  // Both folds open from the keyboard and fit a small phone.
  await fold(page, 'Fix something').locator(':scope > summary').press('Enter');
  await expect(page.getByRole('list', { name: 'Finish order' })).toBeVisible();
  await expect(page.getByText('Rider rulings', { exact: true })).toBeVisible();
  await fold(page, 'More checks').locator(':scope > summary').press('Enter');
  await expect(page.getByRole('list', { name: 'Wrap-up checks' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a crossing to fix opens Fix something, on load or after a reload, unless the official closed it', async ({ page }) => {
  let crossings = [crossing('a', 101, 3_000)];
  await openReview(page, () => crossings);
  const fix = fold(page, 'Fix something');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
  await expect(fix).not.toHaveAttribute('open');

  crossings = [...crossings, crossing('b', null, 6_000)];
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(fix).toHaveAttribute('open');

  // Closed by the official: a clean reload and then a new problem leave it closed.
  await fix.locator(':scope > summary').click();
  await expect(fix).not.toHaveAttribute('open');
  const summary = page.getByRole('region', { name: 'This wave' });
  crossings = [crossing('a', 101, 3_000)];
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(summary).toContainText('No crossings need a fix.');
  crossings = [...crossings, crossing('b', null, 6_000)];
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(summary).toContainText('1 crossing still needs a fix.');
  await expect(fix).not.toHaveAttribute('open');

  // A fresh visit opens it again.
  await page.reload();
  await expect(fix).toHaveAttribute('open');
});

test('a missing gun time leaves both folds closed', async ({ page }) => {
  await openReview(page, () => [crossing('a', 101, 3_000)], null);
  const summary = page.getByRole('region', { name: 'This wave' });
  await expect(summary).toContainText('The gun time is still missing.');
  await expect(summary).toContainText('You can’t approve the results until the gun time is recorded.');
  for (const name of ['Fix something', 'More checks']) {
    await expect(fold(page, name)).not.toHaveAttribute('open');
  }
  await expect(page.getByRole('list', { name: 'Wrap-up checks' })).toBeHidden();
});

test('finishing the last fix leaves Fix something open so the order stays on screen', async ({ page }) => {
  let crossings = [crossing('a', 101, 3_000), crossing('b', null, 6_000)];
  await openReview(page, () => crossings);
  const fix = fold(page, 'Fix something');
  const checks = fold(page, 'More checks');
  await expect(fix).toHaveAttribute('open');
  await expect(checks).not.toHaveAttribute('open');
  await expect(page.getByRole('list', { name: 'Finish order' }).getByText('Unknown rider')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Wrap-up checks' })).toBeHidden();

  crossings = [crossing('a', 101, 3_000)];
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByRole('region', { name: 'This wave' })).toContainText('No crossings need a fix.');
  await expect(fix).toHaveAttribute('open');
  await expect(page.getByRole('list', { name: 'Finish order' })).toBeVisible();
  await expect(checks).not.toHaveAttribute('open');
  await expect(page.getByRole('list', { name: 'Wrap-up checks' })).toBeHidden();
});
