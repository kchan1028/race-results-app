// @covers supabase/migrations/20261209194000_remove_official_crossing.sql
// @covers supabase/migrations/20261209183000_record_paper_finish_count.sql
// @covers src/app/time/**/review/**
// @covers src/app/globals.css
// @covers src/app/status-icon.tsx
import { expect, test, type Page, type Route } from '@playwright/test';

test('an official checks wave evidence and places a rider without a time @smoke', async ({ page }) => {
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
  const deviceCheck = page.getByRole('list', { name: 'Wrap-up checks' }).getByRole('listitem').filter({ hasText: 'device reports matched' });
  await expect(deviceCheck).toHaveText('0 of 1 device reports matched Check');
  await expect(deviceCheck).toHaveAttribute('data-state', 'check');
  await expect(deviceCheck.locator('svg path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(deviceCheck.locator('svg')).toHaveCSS('background-color', 'rgb(228, 231, 235)');
  await expect(deviceCheck.locator('span').last()).toHaveCSS('color', 'rgb(71, 76, 85)');
  await expect(deviceCheck.locator('span').last()).toHaveCSS('background-color', 'rgb(228, 231, 235)');
  await expect(page.getByText('Lap confirmation: missing')).toBeVisible();
  const lapCheck = page.getByRole('list', { name: 'Wrap-up checks' }).getByRole('listitem').filter({ hasText: 'Lap confirmation' });
  await expect(lapCheck).toHaveText('Lap confirmation: missing To do');
  await expect(lapCheck).toHaveAttribute('data-state', 'todo');
  await expect(lapCheck.locator('svg path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(lapCheck.locator('svg')).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  await expect(lapCheck.locator('span').last()).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(lapCheck.locator('span').last()).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  const bibField = page.getByLabel('Rider bib');
  const save = page.getByRole('button', { name: 'Save placement' });
  expect((await bibField.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  expect((await save.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  await bibField.fill('102');
  const anchor = page.getByLabel('Place before');
  await expect(anchor.getByRole('option', { name: 'Bib 103 · Crossing 1 · 0.750 s' })).toHaveCount(1);
  await anchor.selectOption({ label: 'Bib 103 · Crossing 3 · 2.000 s' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Bib 102 placed without a measured time.');
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101', 'Bib 102 · No measured time', 'Bib 103']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));
}

function crossing(raceId: string, bib: number | null, crossingId: string, time: number | null, extra: Record<string, unknown> = {}) {
  return {
    race_id: raceId, crossing_id: crossingId, version: 1, bib,
    state: 'accepted', deleted: false, captured_at_ms: time ?? 10_000,
    crossed_at_ms: time, insert_before_crossing_id: null,
    ...extra,
  };
}

function reviewBody(fields: Record<string, unknown>) {
  return {
    discipline: 'criterium', gun_time_ms: 0, lap_confirmation: 'current',
    device_evidence: [], wave_bibs: [101], crossings: [],
    ...fields,
  };
}

async function fulfillReview(route: Route, body: unknown) {
  await route.fulfill({ json: [body] });
}

test('a signed-out official is asked to sign in before the wave loads @smoke', async ({ page }) => {
  let loads = 0;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => {
    loads += 1;
    return route.fulfill({ json: [] });
  });

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('heading', { name: 'Wave review' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to review a wave' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByLabel('Rider bib')).toHaveCount(0);
  expect(loads).toBe(0);
});

test('the review stays on its loading status until the wave arrives', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-load';
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/rest/v1/rpc/load_official_wave_review', async (route) => {
    await gate;
    await fulfillReview(route, reviewBody({
      discipline: 'road',
      crossings: [crossing(waveId, 101, 'cross-101', 1_000)],
    }));
  });

  await page.goto(`/time/${waveId}/review`);
  await expect(page.getByRole('status')).toHaveText('Loading wave review…');
  release();
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText(['Bib 101']);
  await expect(page.getByText('Loading wave review…')).toHaveCount(0);
});

test('a refused review load explains the assignment and shows no placement form', async ({ page }) => {
  await signIn(page);
  let waveIdSent = '';
  await page.route('**/rest/v1/rpc/load_official_wave_review', async (route) => {
    waveIdSent = route.request().postDataJSON().wave_id;
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'permission denied', code: '42501' }),
    });
  });

  await page.goto('/time/missing-wave/review');
  await expect(page.getByText('Couldn’t open this wave for review. Check your event assignment and connection.')).toBeVisible();
  await expect(page.getByLabel('Rider bib')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish order' })).toHaveCount(0);
  expect(waveIdSent).toBe('missing-wave');
});

test('a bib that is not in the wave is rejected before anything is saved', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-invalid-bib';
  let places = 0;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102],
    crossings: [crossing(waveId, 101, 'anchor-101', 5_000)],
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    places += 1;
    return route.fulfill({ json: null });
  });

  await page.goto(`/time/${waveId}/review`);
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByLabel('Rider bib')).toBeFocused();
  expect(places).toBe(0);

  await page.getByLabel('Rider bib').fill('999');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Select a rider, a measured crossing and an evidence source.');
  expect(places).toBe(0);
});

test('a refused placement retries the same write, and a changed bib gets a new one @smoke', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-retry';
  const writeIds: string[] = [];
  const bibs: number[] = [];
  let releaseFirst = () => {};
  const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102, 104],
    crossings: [crossing(waveId, 101, 'anchor-101', 5_000)],
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', async (route) => {
    const data = route.request().postDataJSON();
    writeIds.push(data.write_id);
    bibs.push(data.rider_bib);
    expect(data).toMatchObject({ wave_id: waveId, anchor_id: 'anchor-101', anchor_version: 1, evidence: 'video' });
    if (writeIds.length === 1) await firstHeld;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'stale anchor', code: 'P0001' }),
    });
  });

  await page.goto(`/time/${waveId}/review`);
  await page.getByLabel('Rider bib').fill('102');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  const saving = page.getByRole('button', { name: 'Saving…' });
  await expect(saving).toBeDisabled();
  releaseFirst();
  await expect(page.getByRole('status')).toHaveText('Couldn’t confirm the placement. Reload if the crossing list has changed.');
  await expect(page.getByRole('button', { name: 'Save placement' })).toBeEnabled();

  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t confirm the placement. Reload if the crossing list has changed.');
  expect(writeIds).toHaveLength(2);
  expect(writeIds[1]).toBe(writeIds[0]);
  expect(bibs).toEqual([102, 102]);

  await page.getByLabel('Rider bib').fill('104');
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect.poll(() => writeIds.length).toBe(3);
  expect(writeIds[2]).not.toBe(writeIds[0]);
  expect(bibs[2]).toBe(104);
  await expect(page.getByLabel('Rider bib')).toHaveValue('104');
});

test('a judge ruling places the rider before the measured crossing and clears the form', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-judge';
  const crossings = [crossing(waveId, 101, 'anchor-101', 5_000)];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    device_evidence: [{ device_id: 'matched-device', status: 'matched' }],
    wave_bibs: [101, 102],
    crossings,
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({
      wave_id: waveId, rider_bib: 102, anchor_id: 'anchor-101', anchor_version: 1, evidence: 'judge',
    });
    crossings.push(crossing(waveId, 102, 'placed-102', null, { insert_before_crossing_id: 'anchor-101' }));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  await expect(page.getByRole('list', { name: 'Wrap-up checks' }).getByRole('listitem')).toHaveText([
    'Gun time: Recorded Done',
    '0 crossings to fix Done',
    'Lap confirmation: current Done',
    '1 of 1 device reports matched Done',
  ]);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101']);
  await page.getByLabel('Rider bib').fill('102');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Judge’s ruling' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Bib 102 placed without a measured time.');
  await expect(order.getByRole('listitem')).toHaveText(['Bib 102 · No measured time', 'Bib 101']);
  await expect(page.getByLabel('Rider bib')).toHaveValue('');
  await expect(page.getByLabel('Place before')).toHaveValue('');
  await expect(page.getByLabel('Evidence', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Place before').getByRole('option')).toHaveText([
    'Select a measured crossing',
    'Bib 101',
  ]);
});

test('a road wave shows device evidence, fix counts and ignores crossings that do not score', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-road';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    discipline: 'road',
    gun_time_ms: null,
    lap_confirmation: 'stale',
    device_evidence: [
      { device_id: 'matched1-device', status: 'matched' },
      { device_id: 'missing1-device', status: 'missing' },
      { device_id: 'resumed1-device', status: 'resumed' },
      { device_id: 'mismatch-device', status: 'count_mismatch' },
      { device_id: 'conflict-device', status: 'report_conflict' },
      { device_id: 'mystery1-device', status: 'other' },
    ],
    wave_bibs: [101, 104, 102],
    crossings: [
      crossing(waveId, null, 'mark-sprint', 800, { unresolved_sprint: true }),
      crossing(waveId, null, 'mark-open', 1_000),
      crossing(waveId, 999, 'foreign-999', 2_000),
      crossing(waveId, 101, 'cross-101', 3_000),
      crossing(waveId, 101, 'cross-101-rejected', 3_500, { state: 'rejected' }),
      crossing(waveId, 104, 'cross-104', 9_000),
      crossing(waveId, 104, 'cross-104', 4_000, { version: 2 }),
      crossing(waveId, 102, 'cross-102', 1_500),
      crossing(waveId, 102, 'cross-102', 1_500, { version: 2, deleted: true }),
      crossing(waveId, 105, 'proposed-105', 500, { state: 'proposed' }),
      crossing('other-wave', 101, 'other-wave-101', 100),
    ],
  })));

  await page.goto(`/time/${waveId}/review`);
  const wrapUp = page.getByRole('list', { name: 'Wrap-up checks' }).getByRole('listitem');
  await expect(wrapUp).toHaveText([
    'Gun time: Missing To do',
    '2 crossings to fix To do',
    '1 of 6 device reports matched Check',
  ]);
  await expect(wrapUp.nth(0)).toHaveAttribute('data-state', 'todo');
  await expect(wrapUp.nth(1)).toHaveAttribute('data-state', 'todo');
  await expect(wrapUp.nth(2)).toHaveAttribute('data-state', 'check');
  await expect(wrapUp.nth(2).locator('svg path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(wrapUp.nth(2).locator('span').last()).toHaveCSS('color', 'rgb(71, 76, 85)');
  await expect(wrapUp.nth(2).locator('span').last()).toHaveCSS('background-color', 'rgb(228, 231, 235)');
  await expect(wrapUp.nth(2).locator('span').last()).toHaveCSS('border-top-left-radius', '6px');
  await expect(wrapUp.nth(0).locator('span').last()).toHaveCSS('border-top-left-radius', '6px');
  await expect(wrapUp.nth(0).locator('span').last()).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(wrapUp.nth(0).locator('span').last()).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  await expect(page.getByText('Lap confirmation')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish evidence by device' }).getByRole('listitem')).toHaveText([
    'matched1 · Matched',
    'missing1 · No finish report',
    'resumed1 · Device resumed',
    'mismatch · Count differs',
    'conflict · Reports disagree',
    'mystery1 · Unknown status',
  ]);
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText([
    'Unknown rider',
    'Unknown rider',
    'Bib 999',
    'Bib 101',
    'Bib 104',
  ]);
  await expect(page.getByLabel('Place before').getByRole('option')).toHaveText([
    'Select a measured crossing',
    'Unknown rider · Crossing 1',
    'Unknown rider · Crossing 2',
    'Bib 999',
    'Bib 101',
    'Bib 104',
  ]);
});

test('wrap-up checks stay a named list and mark each fact Done or To do @smoke', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-wrap-up-checks';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    lap_confirmation: 'missing',
    device_evidence: [
      { device_id: 'matched-a-device', status: 'matched' },
      { device_id: 'matched-b-device', status: 'matched' },
    ],
    crossings: [crossing(waveId, 101, 'cross-101', 1_000)],
  })));

  await page.goto(`/time/${waveId}/review`);
  const heading = page.getByRole('heading', { name: 'Wrap-up checks', level: 2 });
  const checks = page.getByRole('list', { name: 'Wrap-up checks' });
  await expect(heading).toBeVisible();
  await expect(checks).toHaveAttribute('role', 'list');
  await expect(checks).toHaveCSS('list-style-type', 'none');
  await expect(checks).toHaveAttribute('aria-labelledby', await heading.getAttribute('id') ?? '');
  const items = checks.getByRole('listitem');
  await expect(items).toHaveText([
    'Gun time: Recorded Done',
    '0 crossings to fix Done',
    'Lap confirmation: missing To do',
    '2 of 2 device reports matched Done',
  ]);
  const rows = await items.evaluateAll((nodes) => nodes.map((node) => ({
    state: node.getAttribute('data-state'),
    fact: node.querySelector('span')?.textContent ?? '',
    status: node.querySelector('span:last-of-type')?.textContent ?? '',
  })));
  expect(rows).toEqual([
    { state: 'done', fact: 'Gun time: Recorded', status: 'Done' },
    { state: 'done', fact: '0 crossings to fix', status: 'Done' },
    { state: 'todo', fact: 'Lap confirmation: missing', status: 'To do' },
    { state: 'done', fact: '2 of 2 device reports matched', status: 'Done' },
  ]);
  const icons = checks.locator('svg');
  await expect(icons).toHaveCount(4);
  expect(await icons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-hidden')))).toEqual([
    'true', 'true', 'true', 'true',
  ]);
  await expect(items.nth(0).locator('svg path')).toHaveAttribute('d', 'M5 10.5l3.2 3.2L15 6.8');
  await expect(items.nth(0).locator('svg')).toHaveCSS('background-color', 'rgb(227, 243, 234)');
  await expect(items.nth(2).locator('svg path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(items.nth(2).locator('svg')).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  const doneStatus = items.nth(0).locator('span').last();
  const todoStatus = items.nth(2).locator('span').last();
  await expect(doneStatus).toHaveCSS('color', 'rgb(11, 92, 59)');
  await expect(doneStatus).toHaveCSS('background-color', 'rgb(227, 243, 234)');
  await expect(todoStatus).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(todoStatus).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  const sharedRadius = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.borderRadius = getComputedStyle(document.documentElement).getPropertyValue('--radius');
    document.body.append(probe);
    const radius = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    return radius;
  });
  await expect(doneStatus).toHaveCSS('border-top-left-radius', sharedRadius);
  await expect(doneStatus).toHaveCSS('border-bottom-right-radius', sharedRadius);
  await expect(todoStatus).toHaveCSS('border-top-left-radius', sharedRadius);
  expect(Number.parseFloat(sharedRadius)).toBeLessThan(16);
  expect((await items.nth(2).boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

test('a placement whose measured anchor is gone blocks the finish preview', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-broken-anchor';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102],
    crossings: [
      crossing(waveId, 101, 'measured-101', 1_000),
      crossing(waveId, 102, 'placed-102', null, { insert_before_crossing_id: 'deleted-anchor' }),
    ],
  })));

  await page.goto(`/time/${waveId}/review`);
  await expect(page.getByText('A placement refers to a crossing that no longer has a measured time.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Finish order' })).toHaveCount(0);
  await expect(page.getByLabel('Place before').getByRole('option')).toHaveText([
    'Select a measured crossing',
    'Bib 101',
  ]);
});

test('a review that returns no row asks the official to check the assignment', async ({ page }) => {
  await signIn(page);
  let waveIdSent = '';
  await page.route('**/rest/v1/rpc/load_official_wave_review', async (route) => {
    waveIdSent = route.request().postDataJSON().wave_id;
    await route.fulfill({ json: [] });
  });

  await page.goto('/time/unassigned-wave/review');
  await expect(page.getByText('Couldn’t open this wave for review. Check your event assignment and connection.')).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByLabel('Rider bib')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish order' })).toHaveCount(0);
  expect(waveIdSent).toBe('unassigned-wave');
});

test('a placement sends the latest measured version and the preview uses that time', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-version';
  let saved: { write_id?: string } | undefined;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 104],
    crossings: [
      crossing(waveId, 104, 'cross-104', 9_000, { version: 1 }),
      crossing(waveId, 104, 'cross-104', 3_000, { version: 3 }),
      crossing(waveId, 101, 'cross-101', 5_000),
    ],
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    saved = route.request().postDataJSON();
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'stop', code: 'P0001' }),
    });
  });

  await page.goto(`/time/${waveId}/review`);
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText([
    'Bib 104',
    'Bib 101',
  ]);
  await expect(page.getByText('0 crossings to fix')).toBeVisible();
  await page.getByLabel('Rider bib').fill('101');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 104' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t confirm the placement. Reload if the crossing list has changed.');
  expect(saved).toMatchObject({
    wave_id: waveId,
    rider_bib: 101,
    anchor_id: 'cross-104',
    anchor_version: 3,
    evidence: 'video',
  });
  expect(saved?.write_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
});

test('a wave with no accepted crossings cannot place a rider yet', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-empty';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    crossings: [crossing('other-wave', 101, 'other-101', 1_000)],
  })));

  await page.goto(`/time/${waveId}/review`);
  await expect(page.getByText('No accepted crossings yet.')).toBeVisible();
  await expect(page.getByText('Record a measured crossing before placing a rider.')).toBeVisible();
  await expect(page.getByText('0 crossings to fix')).toBeVisible();
  await expect(page.getByLabel('Rider bib')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish order' })).toHaveCount(0);
});

test('placements before one crossing stay in entry order, and a repeat after success is a new write', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-entry-order';
  const crossings = [crossing(waveId, 101, 'anchor-101', 5_000)];
  const writeIds: string[] = [];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102, 104],
    crossings,
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    writeIds.push(data.write_id);
    const bib = data.rider_bib as number;
    expect(bib).toBe(writeIds.length === 1 ? 102 : 104);
    expect(data).toMatchObject({
      wave_id: waveId, anchor_id: 'anchor-101', anchor_version: 1, evidence: 'video',
    });
    crossings.push(crossing(waveId, bib, `placed-${bib}-${writeIds.length}`, null, {
      insert_before_crossing_id: 'anchor-101',
      captured_at_ms: bib === 104 ? 100 : 500,
    }));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101']);

  await page.getByLabel('Rider bib').fill('102');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(order.getByRole('listitem')).toHaveText(['Bib 102 · No measured time', 'Bib 101']);

  await page.getByLabel('Rider bib').fill('104');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(order.getByRole('listitem')).toHaveText([
    'Bib 104 · No measured time',
    'Bib 102 · No measured time',
    'Bib 101',
  ]);
  expect(writeIds[1]).not.toBe(writeIds[0]);

  await page.getByLabel('Rider bib').fill('104');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect.poll(() => writeIds.length).toBe(3);
  expect(writeIds[2]).not.toBe(writeIds[1]);
  expect(writeIds[2]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  await expect(order.getByRole('listitem')).toHaveText([
    'Bib 104 · No measured time',
    'Bib 102 · No measured time',
    'Bib 101',
  ]);
});

test('a placement of a timed rider replaces that chip line in the preview @smoke', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-replace-chip';
  const crossings = [
    crossing(waveId, 101, 'chip-101', 1_000),
    crossing(waveId, 103, 'chip-103', 5_000),
  ];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 103],
    crossings,
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({
      wave_id: waveId, rider_bib: 101, anchor_id: 'chip-103', anchor_version: 1, evidence: 'video',
    });
    crossings.push(crossing(waveId, 101, 'placed-101', null, {
      insert_before_crossing_id: 'chip-103',
      captured_at_ms: 9_000,
    }));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101', 'Bib 103']);
  await expect(page.getByText('0 crossings to fix')).toBeVisible();
  await page.getByLabel('Rider bib').fill('101');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 103' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Bib 101 placed without a measured time.');
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101 · No measured time', 'Bib 103']);
  await expect(page.getByText('0 crossings to fix')).toBeVisible();
  await expect(page.getByLabel('Place before').getByRole('option')).toHaveText([
    'Select a measured crossing',
    'Bib 101',
    'Bib 103',
  ]);
});

test('a placement is not saved until the crossing and the evidence are chosen', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-incomplete';
  let places = 0;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102],
    crossings: [crossing(waveId, 101, 'anchor-101', 5_000)],
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    places += 1;
    return route.fulfill({ json: null });
  });

  await page.goto(`/time/${waveId}/review`);
  await page.getByLabel('Rider bib').fill('102');
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByLabel('Place before')).toBeFocused();
  expect(places).toBe(0);

  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByLabel('Evidence', { exact: true })).toBeFocused();
  expect(places).toBe(0);
  await expect(page.getByLabel('Rider bib')).toHaveValue('102');
  await expect(page.getByLabel('Place before')).toHaveValue('anchor-101');
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText(['Bib 101']);
});

test('a later measured crossing stays the finish line after an earlier placement', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-later-chip';
  const crossings = [
    crossing(waveId, 101, 'chip-early', 1_000),
    crossing(waveId, 102, 'anchor-102', 3_000),
    crossing(waveId, 101, 'chip-late', 8_000),
  ];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102],
    crossings,
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({
      wave_id: waveId, rider_bib: 101, anchor_id: 'anchor-102', anchor_version: 1, evidence: 'judge',
    });
    crossings.push(crossing(waveId, 101, 'placed-101', null, {
      insert_before_crossing_id: 'anchor-102',
      captured_at_ms: 9_000,
    }));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order.getByRole('listitem')).toHaveText(['Bib 102', 'Bib 101']);
  await page.getByLabel('Rider bib').fill('101');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 102' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Judge’s ruling' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Bib 101 placed without a measured time.');
  await expect(order.getByRole('listitem')).toHaveText(['Bib 102', 'Bib 101']);
  await expect(page.getByText('No measured time')).toHaveCount(0);
});

test('a changed anchor or evidence source is a new placement write', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-write-key';
  const writeIds: string[] = [];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102, 103],
    crossings: [
      crossing(waveId, 101, 'anchor-101', 1_000),
      crossing(waveId, 103, 'anchor-103', 4_000),
    ],
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    writeIds.push(data.write_id);
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'stale anchor', code: 'P0001' }),
    });
  });

  await page.goto(`/time/${waveId}/review`);
  await page.getByLabel('Rider bib').fill('102');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t confirm the placement. Reload if the crossing list has changed.');
  await expect.poll(() => writeIds.length).toBe(1);

  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Judge’s ruling' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect.poll(() => writeIds.length).toBe(2);
  expect(writeIds[1]).not.toBe(writeIds[0]);

  await page.getByLabel('Place before').selectOption({ label: 'Bib 103' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect.poll(() => writeIds.length).toBe(3);
  expect(writeIds[2]).not.toBe(writeIds[1]);

  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect.poll(() => writeIds.length).toBe(4);
  expect(writeIds[3]).toBe(writeIds[2]);
  expect(writeIds[3]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  await expect(page.getByLabel('Rider bib')).toHaveValue('102');
  await expect(page.getByLabel('Place before')).toHaveValue('anchor-103');
  await expect(page.getByLabel('Evidence', { exact: true })).toHaveValue('judge');
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText(['Bib 101', 'Bib 103']);
});

test('a slower reload cannot replace a newer finish order', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-stale-reload';
  const crossings = [crossing(waveId, 101, 'anchor-101', 5_000)];
  let armHold = false;
  let held = false;
  let staleSent = false;
  let releaseStale = () => {};
  const holdStale = new Promise<void>((resolve) => { releaseStale = resolve; });
  await page.route('**/rest/v1/rpc/load_official_wave_review', async (route) => {
    if (armHold && !held) {
      held = true;
      const stale = crossings.map((row) => ({ ...row }));
      await holdStale;
      staleSent = true;
      await fulfillReview(route, reviewBody({ wave_bibs: [101, 102, 104], crossings: stale }));
      return;
    }
    await fulfillReview(route, reviewBody({
      wave_bibs: [101, 102, 104],
      crossings: crossings.map((row) => ({ ...row })),
    }));
  });
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    const bib = data.rider_bib as number;
    crossings.push(crossing(waveId, bib, `placed-${bib}`, null, {
      insert_before_crossing_id: 'anchor-101',
      captured_at_ms: bib === 102 ? 200 : 400,
    }));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order.getByRole('listitem')).toHaveText(['Bib 101']);
  armHold = true;

  await page.getByLabel('Rider bib').fill('102');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Bib 102 placed without a measured time.');
  await expect.poll(() => held).toBe(true);

  await page.getByLabel('Rider bib').fill('104');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(order.getByRole('listitem')).toHaveText([
    'Bib 102 · No measured time',
    'Bib 104 · No measured time',
    'Bib 101',
  ]);

  releaseStale();
  await expect.poll(() => staleSent).toBe(true);
  await page.waitForTimeout(300);
  await expect(order.getByRole('listitem')).toHaveText([
    'Bib 102 · No measured time',
    'Bib 104 · No measured time',
    'Bib 101',
  ]);
});

test('signing out hides the wave and a late load does not bring it back @smoke', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated', email: 'official@example.test' },
  })));
  const waveId = 'wave-sign-out';
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let loads = 0;
  await page.route('**/rest/v1/rpc/load_official_wave_review', async (route) => {
    loads += 1;
    await gate;
    await fulfillReview(route, reviewBody({
      crossings: [crossing(waveId, 101, 'cross-101', 1_000)],
    }));
  });

  await page.goto(`/time/${waveId}/review`);
  await expect(page.getByRole('status')).toHaveText('Loading wave review…');
  await expect.poll(() => loads).toBeGreaterThan(0);

  const other = await context.newPage();
  await other.route('http://127.0.0.1:54399/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/logout')) {
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    if (path.endsWith('/user')) {
      await route.fulfill({
        json: { id: 'fixture-official', aud: 'authenticated', email: 'official@example.test' },
      });
      return;
    }
    await route.fulfill({ status: 200, json: {} });
  });
  await other.goto('/sign-in');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in to review a wave' })).toBeVisible();
  await expect(page.getByText('Loading wave review…')).toHaveCount(0);

  release();
  await page.waitForTimeout(300);
  await expect(page.getByRole('link', { name: 'Sign in to review a wave' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByLabel('Rider bib')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish order' })).toHaveCount(0);
  await other.close();
});

test('a close pair counts as crossings to fix and the choices show time after the gun @smoke', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-close-pair';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    gun_time_ms: 1_000,
    lap_confirmation: 'stale',
    wave_bibs: [101],
    crossings: [
      crossing(waveId, 101, 'cross-101-early', 2_001),
      crossing(waveId, 101, 'cross-101-late', 3_500),
    ],
  })));

  await page.goto(`/time/${waveId}/review`);
  const wrapUp = page.getByRole('list', { name: 'Wrap-up checks' }).getByRole('listitem');
  await expect(wrapUp).toHaveText([
    'Gun time: Recorded Done',
    '2 crossings to fix To do',
    'Lap confirmation: stale To do',
    '0 of 0 device reports matched Check',
  ]);
  await expect(wrapUp.nth(1)).toHaveAttribute('data-state', 'todo');
  await expect(wrapUp.nth(2)).toHaveAttribute('data-state', 'todo');
  await expect(wrapUp.nth(3)).toHaveAttribute('data-state', 'check');
  await expect(page.getByRole('list', { name: 'Finish evidence by device' }).getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText(['Bib 101']);
  await expect(page.getByLabel('Place before').getByRole('option')).toHaveText([
    'Select a measured crossing',
    'Bib 101 · Crossing 1 · 1.001 s',
    'Bib 101 · Crossing 2 · 2.500 s',
  ]);
});

test('a dropped connection on load explains the problem and opens nothing', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.abort('internetdisconnected'));

  await page.goto('/time/wave-offline/review');
  await expect(page.getByText('Couldn’t open this wave for review. Check your event assignment and connection.')).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByLabel('Rider bib')).toHaveCount(0);
});

test('a placement lost to a dropped connection keeps the form and retries the same write', async ({ page }) => {
  await signIn(page);
  const waveId = 'wave-dropped-save';
  const writes: Record<string, unknown>[] = [];
  const crossings = [crossing(waveId, 101, 'anchor-101', 5_000)];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    wave_bibs: [101, 102], crossings,
  })));
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => {
    const data = route.request().postDataJSON();
    writes.push(data);
    if (writes.length === 1) return route.abort('internetdisconnected');
    crossings.push(crossing(data.wave_id, data.rider_bib, data.write_id, null, {
      insert_before_crossing_id: data.anchor_id,
    }));
    return route.fulfill({ json: data.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  await page.getByLabel('Rider bib').fill('102');
  await page.getByLabel('Place before').selectOption({ label: 'Bib 101' });
  await page.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Judge’s ruling' });
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText(/^Couldn’t confirm the placement\./);
  await expect(page.getByLabel('Rider bib')).toHaveValue('102');
  await expect(page.getByLabel('Place before')).toHaveValue('anchor-101');
  await expect(page.getByLabel('Evidence', { exact: true })).toHaveValue('judge');
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem')).toHaveText(['Bib 101']);

  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByRole('status')).toHaveText('Bib 102 placed without a measured time.');
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({
    wave_id: waveId, write_id: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    rider_bib: 102, anchor_id: 'anchor-101', anchor_version: 1, evidence: 'judge',
  });
  expect(writes[1]).toEqual(writes[0]);
  await expect(page.getByRole('list', { name: 'Finish order' }).getByRole('listitem'))
    .toHaveText(['Bib 102 · No measured time', 'Bib 101']);
  await expect(page.getByLabel('Rider bib')).toHaveValue('');
});

test('an official saves and corrects a reported gun time before freeze @smoke', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 320, height: 700 });
  const context = { version: 0, source: null as string | null, timezone: 'America/Los_Angeles', event_date: '2030-04-07', locked: false };
  let gunTime: number | null = null;
  const writes: unknown[] = [];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    gun_time_ms: gunTime, gun_time_context: context,
  })));
  await page.route('**/rest/v1/rpc/record_race_start', (route) => {
    const write = route.request().postDataJSON();
    writes.push(write);
    if (writes.length !== 2) {
      gunTime = write.gun_time_ms;
      context.version += 1;
      context.source = write.start_source;
    }
    return writes.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: context.version });
  });
  await page.route('**/api/waves/gun-time-wave/freeze', (route) => route.fulfill({
    json: route.request().method() === 'POST'
      ? { status: 'frozen', snapshotSeq: 1, results: [], deviceEvidenceComplete: true }
      : { status: 'preview', snapshotSeq: 0, revision: 'a'.repeat(64), results: [], readiness: { freezeBlockers: [] } },
  }));

  await page.goto('/time/gun-time-wave/review');
  const section = page.getByRole('region', { name: 'Gun time' });
  const start = section.getByLabel('Actual start');
  const source = section.getByLabel('Start source');
  const save = section.getByRole('button', { name: 'Save gun time' });
  await expect(start).toHaveAccessibleDescription(/America\/Los_Angeles/);
  await start.fill('2030-04-07T10:00:00.125');
  await source.selectOption('starter_phone');
  await save.click();
  await expect(section.getByRole('status')).toHaveText('Couldn’t confirm the save. Retry with the same time and source.');
  await save.click();
  await expect(section.locator('time')).toHaveText('2030-04-07 10:00:00.125');
  await start.fill('2030-04-07T10:00:00.375');
  await source.selectOption('radio');
  await save.click();
  await expect(section.locator('time')).toHaveText('2030-04-07 10:00:00.375');
  await expect(section.getByText(/Saved.*Radio/)).toBeVisible();
  const first = { wave_id: 'gun-time-wave', expected_version: 0, gun_time_ms: Date.UTC(2030, 3, 7, 17, 0, 0, 125), start_source: 'starter_phone' };
  expect(writes).toEqual([first, first, { ...first, expected_version: 1, gun_time_ms: first.gun_time_ms + 250, start_source: 'radio' }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.getByRole('button', { name: 'Review results' }).click();
  await page.getByRole('button', { name: 'Confirm reviewed results and freeze' }).click();
  await page.getByRole('dialog', { name: 'Freeze this wave?' }).getByRole('button', { name: 'Freeze this wave', exact: true }).click();
  await expect(section.getByText('Gun time is locked after freeze.')).toBeVisible();
  await expect(save).toHaveCount(0);
  await expect(page.getByText('Snapshot 1 saved.')).toBeVisible();
});

test('the gun-time editor distinguishes repeated local times and reloads a stale version', async ({ page }) => {
  await signIn(page);
  const context = { version: 0, source: null as string | null, timezone: 'America/Los_Angeles', event_date: '2030-11-03', locked: false };
  let gunTime: number | null = null;
  let submitted: number | undefined;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    gun_time_ms: gunTime, gun_time_context: context,
  })));
  await page.route('**/rest/v1/rpc/record_race_start', (route) => {
    submitted = route.request().postDataJSON().gun_time_ms;
    gunTime = Date.UTC(2030, 10, 3, 10);
    context.version = 1;
    context.source = 'radio';
    return route.fulfill({ status: 400, json: { code: 'P0012', message: 'Gun time changed' } });
  });
  await page.goto('/time/gun-time-stale/review');
  const section = page.getByRole('region', { name: 'Gun time' });
  const start = section.getByLabel('Actual start');
  const save = section.getByRole('button', { name: 'Save gun time' });
  await start.fill('2030-03-10T02:30');
  await section.getByLabel('Start source').selectOption('radio');
  await save.click();
  await expect(section.getByRole('status')).toHaveText('Enter a valid local time and select its source.');
  expect(submitted).toBeUndefined();

  await start.fill('2030-11-03T01:30');
  await section.getByLabel('Clock change').selectOption({ label: 'Second occurrence' });
  await save.click();
  await expect(section.getByRole('status')).toHaveText(/Another official changed the gun time/);
  await expect(section.locator('time')).toHaveText('2030-11-03 02:00:00.000');
  await expect(save).toBeEnabled();
  expect(submitted).toBe(Date.UTC(2030, 10, 3, 9, 30));
});

test('a wave that is already frozen opens with the saved gun time locked @smoke', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    gun_time_ms: Date.UTC(2030, 3, 7, 17, 0, 0, 125),
    gun_time_context: {
      version: 2, source: 'radio', timezone: 'America/Los_Angeles',
      event_date: '2030-04-07', locked: true,
    },
  })));

  await page.goto('/time/gun-time-locked/review');
  const section = page.getByRole('region', { name: 'Gun time' });
  await expect(section.locator('time')).toHaveText('2030-04-07 10:00:00.125');
  await expect(section.getByText(/Saved 2030-04-07 10:00:00\.125 · Radio/)).toBeVisible();
  // The time of day is the large figure an official checks before freezing; the date stays at reading size.
  const figure = section.locator('time strong');
  await expect(figure).toHaveText('10:00:00.125');
  expect(await figure.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)))
    .toBeGreaterThan(await section.locator('time').evaluate((node) => parseFloat(getComputedStyle(node).fontSize)) * 1.5);
  await expect(figure).toHaveCSS('font-weight', '900');
  await expect(section.getByText('Gun time is locked after freeze.')).toBeVisible();
  await expect(section.getByLabel('Actual start')).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Save gun time' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Freeze results' })).toBeVisible();
});

test('an official records and clears a lap ruling with its source @smoke', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 320, height: 700 });
  const waveId = 'ruling-wave';
  const entryId = 'ruling-entry';
  const entry = {
    entry_id: entryId, bib: 101, version: 0, kind: null as string | null, source: null as string | null,
    laps_down: null as number | null, pull_lap: null, pull_order: null, free_lap_reason: null,
  };
  const writes: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) =>
    fulfillReview(route, reviewBody({ lap_confirmation: entry.version > 0 ? 'stale' : 'current' })));
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => {
    expect(route.request().postDataJSON()).toEqual({ wave_id: waveId });
    return route.fulfill({ json: [entry] });
  });
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => {
    const write = route.request().postDataJSON();
    writes.push(write);
    if (writes.length !== 2) {
      entry.version += 1;
      entry.kind = write.ruling_kind;
      entry.source = write.ruling_source;
      entry.laps_down = write.laps_down_count;
    }
    return writes.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: entry.version });
  });
  await page.goto(`/time/${waveId}/review`);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption(entryId);
  const form = page.getByRole('form', { name: 'Ruling for bib 101' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('laps_down');
  await form.getByLabel('Laps down', { exact: true }).fill('2');
  await form.getByLabel('Ruling source').selectOption('video');
  const save = form.getByRole('button', { name: 'Save ruling' });
  await save.click();
  await expect(page.getByText('Couldn’t confirm the save. Try again with the same details.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Ruling saved for bib 101.')).toBeVisible();
  await expect(page.getByText('Lap confirmation: stale')).toBeVisible();
  await expect(form.getByLabel('Laps down', { exact: true })).toHaveValue('2');
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toMatchObject({
    wave_id: waveId, target_entry_id: entryId, expected_version: 0,
    ruling_kind: 'laps_down', ruling_source: 'video', laps_down_count: 2,
  });

  await form.getByLabel('Ruling', { exact: true }).selectOption('clear');
  await save.click();
  await expect(form.getByLabel('Ruling', { exact: true })).toHaveValue('');
  expect(writes[2]).toMatchObject({ expected_version: 1, ruling_kind: 'clear', laps_down_count: null });
  expect(writes[2].write_id).not.toBe(writes[0].write_id);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a stale road ruling reloads the current version for review', async ({ page }) => {
  await signIn(page);
  const entry = {
    entry_id: 'road-entry', bib: 101, version: 1, kind: 'dnf', source: 'timer',
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  };
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) =>
    fulfillReview(route, reviewBody({ discipline: 'road' })));
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [entry] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ expected_version: 1, ruling_kind: 'dq' });
    Object.assign(entry, { version: 2, kind: 'dns', source: 'judge' });
    return route.fulfill({ status: 400, json: { code: 'P0013', message: 'The ruling changed' } });
  });

  await page.goto('/time/road-ruling-wave/review');
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption(entry.entry_id);
  const form = page.getByRole('form', { name: 'Ruling for bib 101' });
  const ruling = form.getByLabel('Ruling', { exact: true });
  await expect(ruling.getByRole('option', { name: 'Laps down' })).toHaveCount(0);
  await expect(ruling.getByRole('option', { name: 'Free lap' })).toHaveCount(0);
  await ruling.selectOption('dq');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await expect(page.getByText('The ruling changed. Review the latest ruling and try again.')).toBeVisible();
  await expect(ruling).toHaveValue('dns');
  await expect(form.getByLabel('Ruling source')).toHaveValue('judge');
});

test('an official confirms the reviewed lap exceptions and recovers when a ruling changes @smoke', async ({ page }) => {
  await signIn(page);
  const entry = {
    entry_id: 'lap-entry', bib: 101, version: 1, kind: 'laps_down', source: 'judge',
    laps_down: 2, pull_lap: null, pull_order: null, free_lap_reason: null,
  };
  let confirmed = false;
  const writes: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) =>
    fulfillReview(route, reviewBody({ lap_confirmation: confirmed ? 'current' : 'stale' })));
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [entry] }));
  await page.route('**/rest/v1/rpc/confirm_wave_lap_exceptions', (route) => {
    const write = route.request().postDataJSON();
    writes.push(write);
    if (writes.length === 1) return route.abort('connectionreset');
    if (writes.length === 2) {
      Object.assign(entry, { version: 2, laps_down: 3 });
      return route.fulfill({ status: 400, json: { code: 'P0014', message: 'The rulings changed' } });
    }
    confirmed = true;
    return route.fulfill({ json: write.write_id });
  });

  await page.goto('/time/lap-review-wave/review');
  await page.getByText('Rider rulings', { exact: true }).click();
  const section = page.getByRole('region', { name: 'Confirm lap exceptions' });
  const confirm = section.getByRole('button', { name: 'Confirm lap exceptions' });
  await expect(section.getByRole('list')).toHaveText('Bib 101 · 2 laps down');
  await section.getByLabel('Observer name').fill('Fixture observer');
  await confirm.click();
  await expect(section.getByRole('status')).toHaveText('Couldn’t confirm the save. Retry with the same observer.');
  await confirm.click();
  await expect(page.getByText('The rulings changed. Review the latest lap exceptions before confirming.')).toBeVisible();
  await expect(section.getByRole('list')).toHaveText('Bib 101 · 3 laps down');
  await section.getByLabel('Observer name').fill('Fixture observer');
  await confirm.click();
  await expect(page.getByText('Lap confirmation saved.')).toBeVisible();
  await expect(page.getByText('Lap confirmation: current')).toBeVisible();
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toMatchObject({ wave_id: 'lap-review-wave', observed_by: 'Fixture observer', reviewed_rulings: { 'lap-entry': 1 } });
  expect(writes[2]).toMatchObject({ reviewed_rulings: { 'lap-entry': 2 } });
  expect(writes[2].write_id).not.toBe(writes[0].write_id);
});

test('an official records a paper count and live device evidence refreshes @smoke', async ({ page }) => {
  await signIn(page);
  const device = '00000000-0000-4000-8000-000000000010';
  let saved = false;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    device_evidence: [{ device_id: device, status: saved ? 'matched' : 'missing' }],
  })));
  await page.route('**/rest/v1/rpc/record_paper_finish_count', (route) => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ wave_id: 'paper-wave', timing_device_id: device, reported_count: 0 });
    saved = true;
    return route.fulfill({ json: body.write_id });
  });
  await page.goto('/time/paper-wave/review');
  await page.getByText('Record a paper finish count', { exact: true }).click();
  await page.getByLabel('Timing phone').selectOption(device);
  await page.getByLabel('Recorded crossings').fill('0');
  await page.getByRole('button', { name: 'Save paper count' }).click();
  await expect(page.getByText('Paper count saved for phone 00000000.')).toBeVisible();
  await expect(page.getByText('1 of 1 device reports matched')).toBeVisible();
});

test('an assigned official removes a crossing from scoring with a reason @smoke', async ({ page }) => {
  await signIn(page);
  const wave = 'removal-wave';
  const unknown = crossing(wave, null, 'unidentified', 2500);
  let removed = false;
  let originalRequest: unknown;
  await page.route('**/rpc/load_official_wave_review', (route) => fulfillReview(route, reviewBody({
    crossings: removed ? [unknown, { ...unknown, version: 2, deleted: true }] : [unknown],
  })));
  await page.route('**/rpc/remove_official_crossing', (route) => {
    const payload = route.request().postDataJSON();
    expect(payload).toMatchObject({ wave_id: wave, target_crossing: 'unidentified', expected_version: 1, reason: 'Accidental capture' });
    if (!originalRequest) {
      originalRequest = payload;
      return route.abort('connectionreset');
    }
    expect(payload).toEqual(originalRequest);
    removed = true;
    return route.fulfill({ json: payload.write_id });
  });
  await page.goto(`/time/${wave}/review`);
  await page.getByText('Remove a crossing', { exact: true }).click();
  await page.getByLabel('Crossing to remove').selectOption('unidentified');
  await page.getByLabel('Reason for removal').fill('Accidental capture');
  const submit = page.getByRole('button', { name: 'Remove from scoring' });
  await submit.click();
  await expect(page.getByText('Couldn’t confirm removal. Retry with the same details.')).toBeVisible();
  await submit.click();
  await expect(page.getByText('Crossing removed from scoring. Its original capture remains in the history.')).toBeVisible();
  await expect(page.getByText('0 crossings to fix')).toBeVisible();
});
