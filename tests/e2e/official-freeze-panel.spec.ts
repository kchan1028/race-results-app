// @covers src/app/time/**/review/**
import { expect, test } from '@playwright/test';
import { openReviewFolds } from './wave-review-folds';

// What a preview reports for a wave with no saved gun time version and no crossings.
const emptyReview = { gunTimeVersion: 0, crossingVersions: 0 };

test('an official reviews the current input and replays the frozen synthetic finish @smoke', async ({ page }) => {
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
      status: 'preview', reviewState: emptyReview, revision, results, lapRulings: [], snapshotSeq: snapshots,
      readiness: { freezeBlockers: ['rider_results'] },
    } });
  });

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('link', { name: 'Sign off released results' })).toHaveAttribute('href', '/official/fixture-wave/signoff');
  await expect(page.getByRole('list', { name: 'Results to approve' }).getByRole('listitem')).toHaveCount(3);
  const headingOrder = await page.evaluate(() => [...document.querySelectorAll('h2')].map((heading) => heading.textContent));
  expect(headingOrder).toContain('This wave');
  expect(headingOrder.indexOf('This wave')).toBeLessThan(headingOrder.indexOf('Results'));
  expect(headingOrder.indexOf('Results')).toBeLessThan(headingOrder.indexOf('More checks'));
  await confirmFreeze(page);

  const expected = ['Place 1 · Bib 101 · 2.000 s', 'Place 2 · Bib 102 · No measured time', 'Place 3 · Bib 103 · 4.000 s'];
  await expect(page.getByText('Snapshot 1 saved. Device reports are incomplete.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Approved results' }).getByRole('listitem')).toHaveText(expected);

  expect(replays).toBe(0);
  await page.reload();
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  await expect(page.getByRole('list', { name: 'Approved results' }).getByRole('listitem')).toHaveText(expected);
  expect(snapshots).toBe(1);
  expect(replays).toBe(1);
});

async function signedInReview(page: import('@playwright/test').Page, discipline: 'criterium' | 'road' = 'criterium') {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{ discipline, gun_time_ms: 1000, lap_confirmation: 'current',
      device_evidence: [], wave_bibs: [101, 102], crossings: [] }],
  }));
}

const twoRiders = [
  { bib: 101, place: 1, status: 'OK', elapsedMs: 2_000 },
  { bib: 102, place: null, status: 'DNF', elapsedMs: null },
];

async function confirmFreeze(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Approve results' }).click();
  await page.getByRole('dialog', { name: 'Approve these results?' }).getByRole('button', { name: 'Approve results', exact: true }).click();
}

test('freeze blockers are listed and the freeze button stays hidden until they clear @smoke', async ({ page }) => {
  await signedInReview(page);
  let posts = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'POST') posts += 1;
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'b'.repeat(64), results: twoRiders, lapRulings: [], snapshotSeq: 0,
      readiness: { freezeBlockers: ['gun_time', 'crossings', 'rider_results', 'custom_check'] },
    } });
  });

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('list', { name: 'Freeze blockers' }).getByRole('listitem')).toHaveText([
    'Record the actual gun time.', 'Fix the flagged crossings under Fix something.', 'custom_check',
  ]);
  await expect(page.getByRole('list', { name: 'Results to approve' }).getByRole('listitem'))
    .toHaveText(['Place 1 · Bib 101 · 2.000 s', 'DNF · Bib 102']);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Open snapshot/ })).toHaveCount(0);
  expect(posts).toBe(0);
});

test('a wave that changed after review reloads the results before it can be approved', async ({ page }) => {
  await signedInReview(page);
  const revision = 'c'.repeat(64);
  let posts = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/waves/fixture-wave/freeze*', async (route) => {
    if (route.request().method() === 'POST') {
      posts += 1;
      expect(route.request().postDataJSON()).toEqual({ reviewedInput: revision });
      return route.fulfill({ status: 409, json: { status: 'changed' } });
    }
    if (posts > 0) await held;
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision, results: twoRiders, lapRulings: [], snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });

  await page.goto('/time/fixture-wave/review');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: 'Approve results' }).click();
  const dialog = page.getByRole('dialog', { name: 'Approve these results?' });
  await expect(dialog).toContainText('saved as DNF');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await dialog.getByRole('button', { name: 'Go back' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Results to approve' })).toBeVisible();
  expect(posts).toBe(0);
  await confirmFreeze(page);
  await expect(page.getByText('The wave changed. Check the updated results, then approve.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Approved results' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
  release();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
  expect(posts).toBe(1);
});

test('blocked, unknown and failed freeze responses show a message and freeze nothing', async ({ page }) => {
  await signedInReview(page);
  const replies: Array<'blocked' | 'error' | 'abort' | 'bare'> = ['blocked', 'error', 'abort', 'bare'];
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: {
        status: 'preview', reviewState: emptyReview, revision: 'd'.repeat(64), results: twoRiders, lapRulings: [], snapshotSeq: 0,
        readiness: { freezeBlockers: [] },
      } });
    }
    const reply = replies.shift();
    if (reply === 'abort') return route.abort();
    if (reply === 'bare') return route.fulfill({ status: 409, json: { status: 'blocked' } });
    if (reply === 'blocked') return route.fulfill({ status: 409, json: {
      status: 'blocked', reviewState: emptyReview, revision: 'd'.repeat(64), results: twoRiders, lapRulings: [], snapshotSeq: 0, readiness: { freezeBlockers: [] },
    } });
    return route.fulfill({ status: 500, json: { error: 'boom' } });
  });

  await page.goto('/time/fixture-wave/review');

  await confirmFreeze(page);
  await expect(page.getByText('The wave isn’t ready to approve. Finish any steps listed above, then reload the results.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Approved results' })).toHaveCount(0);
  // Even with no blockers listed, a refused approval can’t be repeated until the results reload.
  await expect(page.getByRole('list', { name: 'Results to approve' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reload results' }).click();
  await confirmFreeze(page);
  await expect(page.getByText('Couldn’t confirm the approval. It may have been saved. Reload the results and check for a new snapshot before trying again.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Approved results' })).toHaveCount(0);
  // Start clean, so the aborted request has to show the warning itself.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  await expect(page.getByText('Couldn’t confirm the approval.', { exact: false })).toHaveCount(0);
  await confirmFreeze(page);
  await expect(page.getByText('Couldn’t confirm the approval. It may have been saved. Reload the results and check for a new snapshot before trying again.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Approved results' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload results' })).toBeEnabled();

  // A refusal that carries no results drops the old ones, so nothing can be approved until they reload.
  await confirmFreeze(page);
  await expect(page.getByText('The wave isn’t ready to approve. Finish any steps listed above, then reload the results.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Approved results' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();

  await expect(page.getByRole('list', { name: 'Approved results' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload results' })).toBeEnabled();
});

test('a criterium lists the lap rulings a freeze confirms, and says when there are none @smoke', async ({ page }) => {
  await signedInReview(page);
  const ruling = { laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null };
  let lapRulings: object[] = [
    { ...ruling, bib: 101, kind: 'free_lap', free_lap_reason: 'Fixture crash' },
    { ...ruling, bib: 102, kind: 'laps_down', laps_down: 1 },
    { ...ruling, bib: 103, kind: 'pulled', pull_lap: 4, pull_order: 2 },
  ];
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: 'e'.repeat(64), results: twoRiders, lapRulings, snapshotSeq: 0,
    readiness: { freezeBlockers: ['rider_results'] },
  } }));

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('list', { name: 'Lap rulings to confirm' }).getByRole('listitem')).toHaveText([
    'Bib 101 · Free lap · Fixture crash', 'Bib 102 · 1 lap down', 'Bib 103 · Pulled on lap 4 · order 2',
  ]);
  lapRulings = [];
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('No lap rulings. Approving confirms the laps as shown.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Lap rulings to confirm' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
});

test('a criterium preview without its lap rulings can’t be frozen', async ({ page }) => {
  await signedInReview(page);
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: 'e'.repeat(64), results: twoRiders, snapshotSeq: 0,
    readiness: { freezeBlockers: ['rider_results'] },
  } }));
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByText('Couldn’t load the lap rulings. Reload the results before approving.')).toBeVisible();
  await expect(page.getByText('No lap rulings.', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
});

test('a freeze retries the same rulings after a lost reply, and shows changed rulings before freezing them @smoke', async ({ page }) => {
  await signedInReview(page);
  const ruling = { bib: 101, kind: 'laps_down', pull_lap: null, pull_order: null, free_lap_reason: null };
  let current = { revision: '1'.repeat(64), lapRulings: [{ ...ruling, laps_down: 2 }] };
  const posts: string[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/waves/fixture-wave/freeze*', async (route) => {
    if (route.request().method() === 'GET') {
      if (posts.length === 2) await held;
      return route.fulfill({ json: {
        status: 'preview', reviewState: emptyReview, ...current, results: twoRiders, snapshotSeq: 0, readiness: { freezeBlockers: ['rider_results'] },
      } });
    }
    const { reviewedInput } = route.request().postDataJSON();
    posts.push(reviewedInput);
    if (posts.length === 1) return route.abort('connectionreset');
    if (posts.length === 2) {
      // Another official changed the ruling after this one was reviewed.
      current = { revision: '2'.repeat(64), lapRulings: [{ ...ruling, laps_down: 3 }] };
      return route.fulfill({ status: 409, json: { status: 'changed' } });
    }
    return route.fulfill({ status: 201, json: { status: 'frozen', snapshotSeq: 1, deviceEvidenceComplete: true, results: twoRiders } });
  });

  await page.goto('/time/fixture-wave/review');
  const rulings = page.getByRole('list', { name: 'Lap rulings to confirm' });
  await expect(rulings).toHaveText('Bib 101 · 2 laps down');
  await confirmFreeze(page);
  await expect(page.getByText('Couldn’t confirm the approval. It may have been saved. Reload the results and check for a new snapshot before trying again.')).toBeVisible();
  await expect(rulings).toHaveText('Bib 101 · 2 laps down');
  await confirmFreeze(page);
  await expect(page.getByText('The wave changed. Check the updated results, then approve.')).toBeVisible();
  await expect(rulings).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
  release();
  await expect(rulings).toHaveText('Bib 101 · 3 laps down');
  await confirmFreeze(page);
  await expect(page.getByText('Snapshot 1 saved.')).toBeVisible();
  expect(posts).toEqual(['1'.repeat(64), '1'.repeat(64), '2'.repeat(64)]);
});

test('a road wave freezes without listing or requiring lap rulings @smoke', async ({ page }) => {
  await signedInReview(page, 'road');
  const revision = 'f'.repeat(64);
  let includeRulings = true;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ reviewedInput: revision });
      return route.fulfill({ status: 201, json: {
        status: 'frozen', snapshotSeq: 1, deviceEvidenceComplete: true, results: twoRiders,
      } });
    }
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision, results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
      ...(includeRulings ? { lapRulings: [{
        bib: 101, kind: 'free_lap', laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: 'Fixture crash',
      }] } : {}),
    } });
  });

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('region', { name: 'This wave' })).not.toContainText('Approving confirms the laps');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Lap rulings to confirm' })).toHaveCount(0);
  await expect(page.getByText('No lap rulings. Approving confirms the laps as shown.')).toHaveCount(0);
  await expect(page.getByText('Couldn’t load the lap rulings. Reload the results before approving.')).toHaveCount(0);

  includeRulings = false;
  const reloaded = page.waitForResponse('**/api/waves/fixture-wave/freeze*');
  await page.getByRole('button', { name: 'Reload results' }).click();
  await reloaded;
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
  await expect(page.getByText('Couldn’t load the lap rulings. Reload the results before approving.')).toHaveCount(0);
  await confirmFreeze(page);
  await expect(page.getByText('Snapshot 1 saved.')).toBeVisible();
});

test('a correction reloads the results to approve without another tap @smoke', async ({ page }) => {
  await signedInReview(page, 'road');
  let results = twoRiders;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: '3'.repeat(64), results, snapshotSeq: 0, readiness: { freezeBlockers: [] },
  } }));
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => {
    results = [twoRiders[0], { ...twoRiders[1], status: 'DNS' }];
    return route.fulfill({ json: 1 });
  });

  await page.goto('/time/fixture-wave/review');
  await openReviewFolds(page);
  const rows = page.getByRole('list', { name: 'Results to approve' }).getByRole('listitem');
  await expect(rows).toHaveText(['Place 1 · Bib 101 · 2.000 s', 'DNF · Bib 102']);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dns');
  await form.getByLabel('Ruling source').selectOption('judge');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await expect(rows).toHaveText(['Place 1 · Bib 101 · 2.000 s', 'DNS · Bib 102']);
});

test('losing access clears the results and the review, and Try again loads them back', async ({ page }) => {
  await signedInReview(page, 'road');
  let denied = false;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => denied
    ? route.fulfill({ status: 403, json: { status: 'forbidden' } })
    : route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: '4'.repeat(64), results: twoRiders, snapshotSeq: 0, readiness: { freezeBlockers: [] },
    } }));
  await page.goto('/time/fixture-wave/review');
  const results = page.getByRole('list', { name: 'Results to approve' });
  await expect(results).toBeVisible();
  denied = true;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t open this wave for review.', { exact: false })).toBeVisible();
  await expect(results).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'This wave' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign off released results' })).toHaveCount(0);
  denied = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(results).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign off released results' })).toHaveAttribute('href', '/official/fixture-wave/signoff');
});

test('a session that ended clears the results instead of leaving them ready to approve', async ({ page }) => {
  await signedInReview(page, 'road');
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: '5'.repeat(64), results: twoRiders, snapshotSeq: 0, readiness: { freezeBlockers: [] },
  } }));
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('sb-127-auth-token'));
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'This wave' })).toHaveCount(0);
});

test('results can’t be approved beside an out-of-date gun time and corrections', async ({ page }) => {
  await signedInReview(page, 'road');
  let reviewFails = false;
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => reviewFails
    ? route.fulfill({ status: 503, json: { message: 'unavailable' } })
    : route.fallback());
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: '6'.repeat(64), results: twoRiders, snapshotSeq: 0, readiness: { freezeBlockers: [] },
  } }));
  await page.goto('/time/fixture-wave/review');
  const approve = page.getByRole('button', { name: 'Approve results' });
  await expect(approve).toBeVisible();
  reviewFails = true;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t refresh this wave.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload results' })).toBeEnabled();
  await expect(page.getByRole('list', { name: 'Results to approve' })).toBeVisible();
  await expect(approve).toHaveCount(0);
  reviewFails = false;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(approve).toBeVisible();
  await expect(page.getByText('Couldn’t refresh this wave.', { exact: false })).toHaveCount(0);
});

test('results can’t be approved when the gun time or a crossing changed between the two loads', async ({ page }) => {
  await signedInReview(page, 'road');
  let reviewState = { gunTimeVersion: 1, crossingVersions: 0 };
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState, revision: '7'.repeat(64), results: twoRiders, snapshotSeq: 0, readiness: { freezeBlockers: [] },
  } }));
  await page.goto('/time/fixture-wave/review');
  const approve = page.getByRole('button', { name: 'Approve results' });
  const mismatch = page.getByText('The wave changed while it loaded. Reload the results before approving.');
  await expect(mismatch).toBeVisible();
  await expect(approve).toHaveCount(0);

  reviewState = { gunTimeVersion: 0, crossingVersions: 1 };
  const reloaded = page.waitForResponse('**/api/waves/fixture-wave/freeze*');
  await page.getByRole('button', { name: 'Reload results' }).click();
  await reloaded;
  await expect(mismatch).toBeVisible();
  await expect(approve).toHaveCount(0);

  reviewState = emptyReview;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(approve).toBeVisible();
  await expect(mismatch).toHaveCount(0);
});

test('a correction replaces a stalled load, and the late reply changes nothing', async ({ page }) => {
  await signedInReview(page, 'road');
  let releaseFirst = () => {};
  const held = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let loads = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', async (route) => {
    loads += 1;
    if (loads === 1) {
      await held;
      return route.abort();
    }
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: '8'.repeat(64), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => route.fulfill({ json: 1 }));
  await page.goto('/time/fixture-wave/review');
  await expect.poll(() => loads).toBe(1);
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dns');
  await form.getByLabel('Ruling source').selectOption('judge');
  const reviewReloaded = page.waitForResponse('**/rest/v1/rpc/load_official_wave_review');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await reviewReloaded;
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  expect(loads).toBe(2);
  releaseFirst();
  await expect(page.getByText('Couldn’t load the results.', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
});

test('a failed reload drops the results so they can’t be approved', async ({ page }) => {
  await signedInReview(page, 'road');
  let failReload = false;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (failReload) return route.abort();
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'a1'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();
  failReload = true;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t load the results. Check the wave, then reload the results.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
});

test('incomplete device reports are noted and do not block approval @smoke', async ({ page }) => {
  await signedInReview(page, 'road');
  let evidenceComplete = false;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: 'b1'.repeat(32), results: twoRiders, snapshotSeq: 0,
    readiness: { freezeBlockers: [], liveDeviceEvidenceComplete: evidenceComplete },
  } }));
  await page.goto('/time/fixture-wave/review');
  const note = page.getByText('Device reports are incomplete. This doesn’t block approval; see More checks.');
  await expect(note).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  evidenceComplete = true;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(note).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
});

test('a refusal shows the results and blockers it carried, not the ones just reviewed', async ({ page }) => {
  await signedInReview(page, 'road');
  const revision = 'c1'.repeat(32);
  let posted = false;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'POST') {
      posted = true;
      return route.fulfill({ status: 409, json: {
        status: 'blocked', reviewState: emptyReview, revision, snapshotSeq: 0,
        results: [{ bib: 101, place: 1, status: 'OK', elapsedMs: 9_000 }],
        readiness: { freezeBlockers: ['gun_time'] },
      } });
    }
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision, results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('list', { name: 'Results to approve' }).getByRole('listitem')).toHaveText([
    'Place 1 · Bib 101 · 2.000 s', 'DNF · Bib 102',
  ]);
  await confirmFreeze(page);
  await expect.poll(() => posted).toBe(true);
  await expect(page.getByText('The wave isn’t ready to approve. Finish any steps listed above, then reload the results.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Freeze blockers' }).getByRole('listitem')).toHaveText('Record the actual gun time.');
  await expect(page.getByRole('list', { name: 'Results to approve' }).getByRole('listitem')).toHaveText('Place 1 · Bib 101 · 9.000 s');
  await expect(page.getByRole('button', { name: 'Approve results' })).toHaveCount(0);
});

test('a correction during approval keeps the snapshot and says to reload', async ({ page }) => {
  await signedInReview(page, 'road');
  let releasePost = () => {};
  const held = new Promise<void>((resolve) => { releasePost = resolve; });
  let gets = 0;
  let posts = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', async (route) => {
    if (route.request().method() === 'POST') {
      posts += 1;
      await held;
      return route.fulfill({ status: 201, json: {
        status: 'frozen', snapshotSeq: 1, deviceEvidenceComplete: true, results: twoRiders,
      } });
    }
    gets += 1;
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'd1'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => route.fulfill({ json: 1 }));
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  const loaded = gets;
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dns');
  await form.getByLabel('Ruling source').selectOption('judge');
  await confirmFreeze(page);
  await expect.poll(() => posts).toBe(1);
  const reviewReloaded = page.waitForResponse('**/rest/v1/rpc/load_official_wave_review');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await reviewReloaded;
  expect(gets).toBe(loaded);
  releasePost();
  await expect(page.getByText(
    'Approved. Snapshot 1 saved. The wave changed while you approved it. Reload the results to check.',
  )).toBeVisible();
  await expect(page.getByRole('list', { name: 'Approved results' })).toBeVisible();
  expect(gets).toBe(loaded);
  expect(posts).toBe(1);
});

for (const { reply, warning } of [
  { reply: 'blocked', warning: 'The wave isn’t ready to approve.' },
  { reply: 'lost', warning: 'Couldn’t confirm the approval.' },
]) test(`a correction during a ${reply} approval reloads the results and ${reply === 'lost' ? 'keeps' : 'clears'} the warning`, async ({ page }) => {
  await signedInReview(page, 'road');
  let releasePost = () => {};
  const held = new Promise<void>((resolve) => { releasePost = resolve; });
  let gets = 0;
  let posts = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', async (route) => {
    if (route.request().method() === 'POST') {
      posts += 1;
      await held;
      if (reply === 'lost') return route.abort();
      return route.fulfill({ status: 409, json: {
        status: 'blocked', reviewState: emptyReview, revision: 'd1'.repeat(32), results: twoRiders, snapshotSeq: 0,
        readiness: { freezeBlockers: ['gun_time'] },
      } });
    }
    gets += 1;
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'd1'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => route.fulfill({ json: 1 }));
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  const loaded = gets;
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dns');
  await form.getByLabel('Ruling source').selectOption('judge');
  await confirmFreeze(page);
  await expect.poll(() => posts).toBe(1);
  const reviewReloaded = page.waitForResponse('**/rest/v1/rpc/load_official_wave_review');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await reviewReloaded;
  expect(gets).toBe(loaded);
  releasePost();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  expect(gets).toBe(loaded + 1);
  expect(posts).toBe(1);
  await expect(page.getByText(warning, { exact: false })).toHaveCount(reply === 'lost' ? 1 : 0);
});

test('an open ruling editor picks up a ruling saved elsewhere when the review reloads', async ({ page }) => {
  await signedInReview(page, 'road');
  let ruling = {
    entry_id: 'entry-102', bib: 102, version: 0, kind: null as string | null, source: null as string | null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  };
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [ruling] }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: 'e1'.repeat(32), results: twoRiders, snapshotSeq: 0,
    readiness: { freezeBlockers: [] },
  } }));
  await page.goto('/time/fixture-wave/review');
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  const rider = page.getByLabel('Rider bib for ruling');
  await expect(rider.locator('option')).toHaveText(['Select a bib', '102']);
  ruling = { ...ruling, version: 1, kind: 'dns', source: 'judge' };
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(rider.locator('option')).toHaveText(['Select a bib', '102 · Did not start']);
});

test('Reload results replaces a stalled load without waiting for it', async ({ page }) => {
  await signedInReview(page, 'road');
  let loads = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    loads += 1;
    if (loads === 1) return; // Never answered.
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'f1'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.goto('/time/fixture-wave/review');
  await expect.poll(() => loads).toBe(1);
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  expect(loads).toBe(2);
});

test('a stalled approval times out, and its warning outlasts a failed reload until an approval is saved', async ({ page }) => {
  await signedInReview(page, 'road');
  await page.clock.install();
  let posts = 0;
  let failLoads = false;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'POST') {
      posts += 1;
      if (posts === 1) return; // Never answered.
      return route.fulfill({ status: 201, json: {
        status: 'frozen', snapshotSeq: 1, deviceEvidenceComplete: true, results: twoRiders,
      } });
    }
    if (failLoads) return route.fulfill({ status: 503, json: { error: 'freeze-unavailable' } });
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'f2'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.goto('/time/fixture-wave/review');
  await confirmFreeze(page);
  await expect.poll(() => posts).toBe(1);
  const reload = page.getByRole('button', { name: 'Reload results' });
  await expect(reload).toBeDisabled();
  await page.clock.fastForward(30_000);
  const warning = page.getByText('Couldn’t confirm the approval. It may have been saved.', { exact: false });
  await expect(warning).toBeVisible();

  failLoads = true;
  await reload.click();
  await expect(page.getByText('Couldn’t load the results. Check the wave, then reload the results.')).toBeVisible();
  await expect(warning).toBeVisible();

  failLoads = false;
  await reload.click();
  await expect(warning).toBeVisible();
  await confirmFreeze(page);
  await expect(page.getByText('Approved. Snapshot 1 saved.')).toBeVisible();
  await expect(warning).toHaveCount(0);
});

test('only a snapshot newer than the lost approval clears its warning', async ({ page }) => {
  await signedInReview(page, 'road');
  let head = 1;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'POST') return route.abort();
    const opened = new URL(route.request().url()).searchParams.get('snapshot');
    if (opened) return route.fulfill({ json: { status: 'replayed', snapshotSeq: Number(opened), results: twoRiders } });
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'f3'.repeat(32), results: twoRiders, snapshotSeq: head,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.goto('/time/fixture-wave/review');
  await confirmFreeze(page);
  const warning = page.getByText('Couldn’t confirm the approval. It may have been saved.', { exact: false });
  await expect(warning).toBeVisible();
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  await expect(page.getByRole('heading', { name: 'Snapshot 1', exact: true })).toBeVisible();
  await expect(warning).toBeVisible();
  head = 2;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await page.getByRole('button', { name: 'Open snapshot 2' }).click();
  await expect(page.getByRole('heading', { name: 'Snapshot 2', exact: true })).toBeVisible();
  await expect(warning).toHaveCount(0);
});

test('an approval stuck refreshing the session times out without being sent', async ({ page }) => {
  await signedInReview(page, 'road');
  await page.clock.install();
  let posts = 0;
  let releaseToken = () => {};
  const held = new Promise<void>((resolve) => { releaseToken = resolve; });
  let refreshes = 0;
  await page.route('**/auth/v1/token*', async (route) => {
    refreshes += 1;
    await held;
    return route.abort();
  });
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (route.request().method() === 'POST') posts += 1;
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'f4'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  // The session expires while the page is open, so approving has to refresh it first.
  await page.evaluate(() => {
    const key = 'sb-127-auth-token';
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), expires_at: 1 }));
  });
  await confirmFreeze(page);
  await expect.poll(() => refreshes).toBeGreaterThan(0);
  const reload = page.getByRole('button', { name: 'Reload results' });
  await expect(reload).toBeDisabled();
  await page.clock.fastForward(30_000);
  await expect(page.getByText('Couldn’t send the approval. Reload the results, then try again.')).toBeVisible();
  await expect(reload).toBeEnabled();
  releaseToken();
  await expect(page.getByText('Couldn’t confirm the approval.', { exact: false })).toHaveCount(0);
  expect(posts).toBe(0);
});

test('a correction keeps an open snapshot and the official results being entered for it', async ({ page }) => {
  await signedInReview(page, 'road');
  let loads = 0;
  let failLoads = false;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    if (new URL(route.request().url()).searchParams.has('snapshot')) {
      return route.fulfill({ json: { status: 'replayed', snapshotSeq: 1, results: twoRiders } });
    }
    loads += 1;
    if (failLoads) return route.fulfill({ status: 503, json: { error: 'freeze-unavailable' } });
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'f5'.repeat(32), results: twoRiders, snapshotSeq: 1,
      readiness: { freezeBlockers: [] },
    } });
  });
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => route.fulfill({ json: 1 }));
  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  const draft = page.getByLabel('Official results for snapshot 1');
  await draft.fill('101\tOK\t1');
  const loaded = loads;
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dns');
  await form.getByLabel('Ruling source').selectOption('judge');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await expect(page.getByText('The wave changed after this snapshot opened. Reload the results to see the current ones.')).toBeVisible();
  await expect(draft).toHaveValue('101\tOK\t1');
  expect(loads).toBe(loaded);

  // A reload that fails keeps them too.
  failLoads = true;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t load the results. Check the wave, then reload the results.')).toBeVisible();
  await expect(draft).toHaveValue('101\tOK\t1');
  failLoads = false;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  await expect(draft).toHaveCount(0);
});

test('a ruling saved while an open snapshot reloads replaces that reload', async ({ page }) => {
  await signedInReview(page, 'road');
  let releaseStale = () => {};
  const held = new Promise<void>((resolve) => { releaseStale = resolve; });
  let loads = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', async (route) => {
    if (new URL(route.request().url()).searchParams.has('snapshot')) {
      return route.fulfill({ json: { status: 'replayed', snapshotSeq: 1, results: twoRiders } });
    }
    loads += 1;
    const load = loads;
    if (load === 2) await held;
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: String(load).repeat(64), snapshotSeq: 1,
      results: load === 3 ? [twoRiders[0], { ...twoRiders[1], status: 'DNS' }] : twoRiders,
      readiness: { freezeBlockers: [] },
    } }).catch(() => {}); // The replaced request is already cancelled.
  });
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => route.fulfill({ json: 1 }));
  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  await expect(page.getByRole('list', { name: 'Approved results' })).toBeVisible();
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dns');
  await form.getByLabel('Ruling source').selectOption('judge');
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect.poll(() => loads).toBe(2);
  await form.getByRole('button', { name: 'Save ruling' }).click();
  const rows = page.getByRole('list', { name: 'Results to approve' }).getByRole('listitem');
  await expect(rows).toHaveText(['Place 1 · Bib 101 · 2.000 s', 'DNS · Bib 102']);
  releaseStale();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  await expect(rows).toHaveText(['Place 1 · Bib 101 · 2.000 s', 'DNS · Bib 102']);
  expect(loads).toBe(3);
});

test('approval uses the gun time version and every crossing version on screen @smoke', async ({ page }) => {
  await signedInReview(page, 'road');
  const gunTime = {
    version: 3, source: 'radio' as const, timezone: 'America/Los_Angeles', event_date: '2026-06-01', locked: false,
  };
  // Two saved versions of one crossing. The screen counts both, not only the latest.
  const crossings = [1, 2].map((version) => ({
    race_id: 'fixture-wave', crossing_id: 'crossing-101', version, bib: 101,
    state: 'accepted', deleted: false, captured_at_ms: version * 1_000,
    crossed_at_ms: version * 1_000, insert_before_crossing_id: null,
  }));
  let gunVersion = gunTime.version;
  let reviewState: { gunTimeVersion: number; crossingVersions: number } | undefined = {
    gunTimeVersion: 2, crossingVersions: crossings.length,
  };
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({ json: [{
    discipline: 'road', gun_time_ms: 1_000, gun_time_context: { ...gunTime, version: gunVersion },
    lap_confirmation: 'current', device_evidence: [], wave_bibs: [101], crossings,
  }] }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', revision: 'c2'.repeat(32), results: twoRiders, snapshotSeq: 0,
    readiness: { freezeBlockers: [] },
    ...(reviewState ? { reviewState } : {}),
  } }));

  await page.goto('/time/fixture-wave/review');
  const mismatch = page.getByText('The wave changed while it loaded. Reload the results before approving.');
  const approve = page.getByRole('button', { name: 'Approve results' });
  await expect(mismatch).toBeVisible();
  await expect(approve).toHaveCount(0);

  reviewState = { gunTimeVersion: gunTime.version, crossingVersions: 1 };
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(mismatch).toBeVisible();
  await expect(approve).toHaveCount(0);

  reviewState = undefined;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(mismatch).toBeVisible();
  await expect(approve).toHaveCount(0);

  reviewState = { gunTimeVersion: gunTime.version, crossingVersions: crossings.length };
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(approve).toBeEnabled();
  await expect(mismatch).toHaveCount(0);

  gunVersion = gunTime.version + 1;
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(mismatch).toBeVisible();
  await expect(approve).toHaveCount(0);
});

test('a denied review reload clears the results instead of keeping a stale copy', async ({ page }) => {
  await signedInReview(page, 'road');
  let review: 'open' | 'expired' | 'unassigned' = 'open';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => {
    if (review === 'expired') return route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'JWT expired', code: 'PGRST301' }),
    });
    if (review === 'unassigned') return route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'permission denied', code: '42501' }),
    });
    return route.fallback();
  });
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({ json: {
    status: 'preview', reviewState: emptyReview, revision: 'd2'.repeat(32), results: twoRiders, snapshotSeq: 0,
    readiness: { freezeBlockers: [] },
  } }));

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();

  review = 'expired';
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t open this wave for review.', { exact: false })).toBeVisible();
  await expect(page.getByText('Couldn’t refresh this wave.', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'This wave' })).toHaveCount(0);

  review = 'open';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeVisible();

  review = 'unassigned';
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t open this wave for review.', { exact: false })).toBeVisible();
  await expect(page.getByText('Couldn’t refresh this wave.', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
});

test('a review load already in flight cannot restore the wave after access is denied', async ({ page }) => {
  await signedInReview(page, 'road');
  let arm: Promise<void> | null = null;
  let release = () => {};
  let pendingLate = 0;
  let settledLate = 0;
  await page.route('**/rest/v1/rpc/load_official_wave_review', async (route) => {
    const wait = arm;
    if (!wait) return route.fallback();
    pendingLate += 1;
    await wait;
    settledLate += 1;
    return route.fulfill({ json: [{
      discipline: 'road', gun_time_ms: 1_000, lap_confirmation: 'current',
      device_evidence: [], wave_bibs: [999], crossings: [],
    }] });
  });
  let loads = 0;
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => {
    loads += 1;
    if (loads > 1) return route.fulfill({ status: 401, json: { status: 'unauthorized' } });
    return route.fulfill({ json: {
      status: 'preview', reviewState: emptyReview, revision: 'e2'.repeat(32), results: twoRiders, snapshotSeq: 0,
      readiness: { freezeBlockers: [] },
    } });
  });

  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('button', { name: 'Approve results' })).toBeEnabled();
  arm = new Promise<void>((resolve) => { release = resolve; });
  await page.getByRole('button', { name: 'Reload results' }).click();
  await expect(page.getByText('Couldn’t open this wave for review.', { exact: false })).toBeVisible();
  await expect.poll(() => pendingLate).toBeGreaterThan(0);
  const waiting = pendingLate;
  release();
  await expect.poll(() => settledLate).toBe(waiting);
  await page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
  }));
  await expect(page.getByText('Couldn’t open this wave for review.', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This wave' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Results to approve' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Finish order' })).toHaveCount(0);
});

test('opening a saved snapshot leaves the gun time open until the review says it is locked', async ({ page }) => {
  await signedInReview(page, 'road');
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({ json: [{
    discipline: 'road', gun_time_ms: 1000, lap_confirmation: 'current', device_evidence: [], wave_bibs: [101, 102], crossings: [],
    gun_time_context: { version: 1, source: 'radio', timezone: 'America/Los_Angeles', event_date: '2030-04-07', locked: false },
  }] }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({
    json: new URL(route.request().url()).searchParams.has('snapshot')
      ? { status: 'replayed', snapshotSeq: 1, results: twoRiders }
      : { status: 'preview', reviewState: { gunTimeVersion: 1, crossingVersions: 0 }, revision: 'f6'.repeat(32),
        results: twoRiders, snapshotSeq: 1, readiness: { freezeBlockers: [] } },
  }));
  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  await expect(page.getByRole('list', { name: 'Approved results' })).toBeVisible();
  await expect(page.getByLabel('Actual start')).toBeEnabled();
  await expect(page.getByText('Gun time is locked after freeze.')).toHaveCount(0);
});
