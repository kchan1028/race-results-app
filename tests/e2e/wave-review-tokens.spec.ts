// @covers src/app/time/**/review/wave-review.module.css
// @covers src/app/globals.css
import { expect, test, type Page, type Route } from '@playwright/test';
import { openReviewFolds } from './wave-review-folds';

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));
}

function crossing(raceId: string, bib: number, crossingId: string, time: number) {
  return {
    race_id: raceId, crossing_id: crossingId, version: 1, bib,
    state: 'accepted', deleted: false, captured_at_ms: time,
    crossed_at_ms: time, insert_before_crossing_id: null,
  };
}

async function fulfillReady(route: Route) {
  const waveId = route.request().postDataJSON().wave_id as string;
  await route.fulfill({
    json: [{
      discipline: 'road',
      gun_time_ms: 1_000,
      lap_confirmation: 'missing',
      device_evidence: [],
      wave_bibs: [101, 102],
      crossings: [crossing(waveId, 101, 'measured-101', 2_000)],
    }],
  });
}

async function fulfillReview(route: Route) {
  const waveId = route.request().postDataJSON().wave_id as string;
  await route.fulfill({
    json: [{
      discipline: 'criterium',
      gun_time_ms: null,
      lap_confirmation: 'missing',
      device_evidence: [{ device_id: 'device-1', status: 'missing' }],
      wave_bibs: [101],
      crossings: [crossing(waveId, 101, 'measured-101', 1_000)],
    }],
  });
}

async function tokenColor(page: Page, name: string) {
  return page.evaluate((token) => {
    const probe = document.createElement('div');
    probe.style.background = getComputedStyle(document.documentElement).getPropertyValue(token);
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, name);
}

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

function reviewControls(page: Page) {
  const checks = page.getByRole('list', { name: 'Wrap-up checks' });
  return {
    bib: page.getByLabel('Rider bib'),
    placeBefore: page.getByLabel('Place before'),
    save: page.getByRole('button', { name: 'Save placement' }),
    checks,
    todo: checks.getByRole('listitem').filter({ hasText: 'Gun time: Missing' }),
    advisory: checks.getByRole('listitem').filter({ hasText: 'device reports matched' }),
  };
}

async function expectTokenPaint(page: Page) {
  const { bib, placeBefore, save, checks, todo, advisory } = reviewControls(page);
  const radius = await sharedRadius(page);
  // 0.5rem is 8px; the shared race-panel radius is 6px.
  expect(radius).toBe('6px');
  const border = await tokenColor(page, '--color-border');
  for (const control of [bib, placeBefore, save]) {
    await expect(control).toHaveCSS('border-top-left-radius', radius);
    await expect(control).toHaveCSS('border-bottom-right-radius', radius);
    await expect(control).toHaveCSS('border-top-color', border);
  }
  await expect(save).toHaveCSS('background-color', await tokenColor(page, '--color-accent'));
  await expect(save).toHaveCSS('color', await tokenColor(page, '--color-on-accent'));
  await bib.focus();
  await expect(bib).toHaveCSS('outline-color', await tokenColor(page, '--color-focus'));
  await expect(checks).toHaveCSS('border-top-color', await tokenColor(page, '--color-rule'));
  await expect(todo.locator('span').last()).toHaveCSS('color', await tokenColor(page, '--color-attention'));
  await expect(todo.locator('span').last()).toHaveCSS('background-color', await tokenColor(page, '--color-attention-wash'));
  await expect(advisory.locator('span').last()).toHaveCSS('color', await tokenColor(page, '--color-muted'));
  await expect(advisory.locator('span').last()).toHaveCSS('background-color', await tokenColor(page, '--color-check-wash'));
  const reload = page.getByRole('button', { name: 'Reload results' });
  await expect(reload).toHaveCSS('background-color', await tokenColor(page, '--color-surface'));
  await expect(reload).toHaveCSS('color', await tokenColor(page, '--color-text'));
  await expect(reload).toHaveCSS('border-top-color', await tokenColor(page, '--color-text'));
}

async function expectNoLegacyFallback(page: Page) {
  const { bib, placeBefore, save, checks, todo, advisory } = reviewControls(page);
  // A cycle makes each token guaranteed-invalid, so a leftover fallback would paint the old theme.
  await page.evaluate(() => {
    for (const name of [
      '--radius', '--color-border', '--color-accent', '--color-focus', '--color-rule',
      '--color-attention', '--color-attention-wash', '--color-muted', '--color-check-wash',
      '--color-surface', '--color-text',
    ]) {
      document.documentElement.style.setProperty(name, `var(${name})`);
    }
  });
  await bib.focus();
  await expect(bib).toHaveCSS('border-top-left-radius', '0px');
  await expect(placeBefore).toHaveCSS('border-top-left-radius', '0px');
  await expect(save).toHaveCSS('border-top-left-radius', '0px');
  await expect(bib).not.toHaveCSS('border-top-color', 'rgb(107, 119, 115)');
  await expect(save).not.toHaveCSS('background-color', 'rgb(11, 93, 75)');
  await expect(bib).not.toHaveCSS('outline-color', 'rgb(29, 78, 216)');
  await expect(checks).not.toHaveCSS('border-top-color', 'rgb(213, 219, 216)');
  await expect(todo.locator('span').last()).not.toHaveCSS('color', 'rgb(122, 65, 0)');
  await expect(todo.locator('span').last()).not.toHaveCSS('background-color', 'rgb(251, 239, 217)');
  await expect(advisory.locator('span').last()).not.toHaveCSS('color', 'rgb(70, 84, 79)');
  await expect(advisory.locator('span').last()).not.toHaveCSS('background-color', 'rgb(233, 236, 234)');
  const reload = page.getByRole('button', { name: 'Reload results' });
  await expect(reload).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(reload).not.toHaveCSS('background-color', 'rgb(22, 26, 33)');
  await expect(reload).not.toHaveCSS('color', 'rgb(11, 11, 12)');
  await expect(reload).not.toHaveCSS('color', 'rgb(241, 243, 246)');
}

test('the review page states this wave in plain English before a freeze', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page);
  await page.route('**/rest/v1/rpc/load_official_wave_review', fulfillReview);
  await page.goto('/time/wave-review-tokens/review');
  const summary = page.getByRole('region', { name: 'This wave' });
  await expect(summary).toContainText(
    'This criterium has 1 rider. The finish order shows 1 rider. No crossings need a fix. The gun time is still missing. Approving confirms the laps and lap rulings shown with the results. You can’t approve the results until the gun time is recorded.',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.unroute('**/rest/v1/rpc/load_official_wave_review');
  await page.route('**/rest/v1/rpc/load_official_wave_review', fulfillReady);
  await page.goto('/time/wave-review-ready/review');
  await expect(page.getByRole('region', { name: 'This wave' })).toContainText(
    'This road race has 2 riders. The finish order shows 1 rider. No crossings need a fix. The gun time is recorded. When the results look right, approve them. A rider with no finish and no ruling is saved as DNF.',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('placement controls use the shared radius and theme tokens, with no legacy color fallback @smoke', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/load_official_wave_review', fulfillReview);
  await page.goto('/time/wave-review-tokens/review');
  await openReviewFolds(page);
  await expectTokenPaint(page);
  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectTokenPaint(page);
  await expectNoLegacyFallback(page);
});
