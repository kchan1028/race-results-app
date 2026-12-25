// @covers src/app/official/**
// @covers src/shared/results/change-text.ts
import { expect, test, type Page } from '@playwright/test';
import { signInWithStaffTabs } from './staff-session-fixture';

const wave = {
  eventName: 'Fixture Omnium', waveName: 'Women 3', timezone: 'America/Los_Angeles', released: 2 as number | null, official: null as number | null, version: 4, current: true,
  categories: [{ name: 'Women 3', bibs: [101, 102] }, { name: 'Women 4', bibs: [201] }],
  changeCount: 1,
  changes: [{ id: 1, atMs: 1_901_808_000_000, action: 'released', reason: null as string | null, mine: false, byAccount: true,
    before: null as object | null, after: { snapshot: 2 } as object | null }],
};
const results = [
  { bib: 201, place: 1, status: 'OK', elapsedMs: 3_700_000 },
  { bib: 102, place: 1, status: 'OK', elapsedMs: 3_600_000 },
  { bib: 101, place: null, status: 'DNF', elapsedMs: null },
];

async function open(page: Page, state: Partial<typeof wave> = {}) {
  const current = { ...wave, ...state };
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ json: current }));
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({ json: { status: 'replayed', snapshotSeq: 2, results } }));
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByText('Women 3 · Fixture Omnium')).toBeVisible();
  return current;
}

test('an official checks each category, confirms, and locks the results @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const state = await open(page);
  await expect(page).toHaveTitle('Results sign-off · Race Results App');
  await expect(page.getByRole('region', { name: 'Sign-off status' })).toContainText('Check the results and settle any protests.');
  await expect(page.getByText('1 finisher · 1 DNF')).toBeVisible();
  await expect(page.getByText('1 finisher', { exact: true })).toBeVisible();
  const women3 = page.getByRole('list', { name: 'Results for Women 3' });
  await expect(women3.getByRole('listitem')).toHaveText(['Place 1 · Bib 102 · 1:00:00', 'DNF · Bib 101']);
  await expect(women3).toHaveCSS('list-style-type', 'none');
  await expect(page.getByRole('list', { name: 'Results for Women 4' }).getByRole('listitem')).toHaveText(['Place 1 · Bib 201 · 1:01:40']);
  await expect(page.getByRole('heading', { name: 'Changes since release' })).toBeVisible();
  await expect(page.getByText('Showing the newest')).toHaveCount(0);
  await expect(page.getByText('No changes yet')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem')).toHaveText([
    /Snapshot 2 released\s*Another staff member · Apr 7, 2030, 9:00/,
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const sent: unknown[] = [];
  await page.route('**/rest/v1/rpc/sign_off_wave', (route) => {
    sent.push(route.request().postDataJSON());
    state.official = 2;
    state.changes = [{ ...wave.changes[0], id: 2, action: 'signed_off', mine: true }, ...wave.changes];
    return route.fulfill({ status: 204 });
  });
  const signOff = page.getByRole('button', { name: 'Sign off results' });
  await signOff.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Sign off these results?' })).toBeVisible();
  await expect(dialog).toContainText('Check that no protest is open.');
  await expect(dialog).toContainText('Signing off locks the placings, rulings and start list.');
  await dialog.getByRole('button', { name: 'Go back' }).click();
  expect(sent).toEqual([]);
  await signOff.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
  await expect(page.getByText('Results signed off.')).toBeVisible();
  await expect(page.getByText('You signed snapshot 2 on Apr 7, 2030')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem')).toHaveText([
    /Snapshot 2 signed off\s*You · Apr 7, 2030, 9:00/,
    /Snapshot 2 released\s*Another staff member · Apr 7, 2030, 9:00/,
  ]);
  await expect(signOff).toHaveCount(0);
  expect(sent).toEqual([{ target_wave: 'fixture-wave', release_snapshot: 2, expected_version: 4 }]);
});

test('reopening needs a reason', async ({ page }) => {
  const state = await open(page, { official: 2, current: false });
  await expect(page.getByText('New timing arrived after sign-off.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Reopen these results' })).toBeVisible();
  await expect(page.getByText('The reason is kept in the change log. The results stay public as provisional.')).toBeVisible();
  await expect(page.getByLabel('Reason')).toHaveAttribute('maxlength', '500');
  const sent: unknown[] = [];
  let refused = true;
  await page.route('**/rest/v1/rpc/reopen_wave', (route) => {
    sent.push(route.request().postDataJSON());
    if (refused) return route.fulfill({ status: 400, json: { code: '55000', message: 'A protest is still open.' } });
    state.official = null;
    state.changes = [{ ...wave.changes[0], id: 3, action: 'reopened', reason: 'Late protest', before: { snapshot: 2 }, after: null }];
    return route.fulfill({ status: 204 });
  });
  const reopen = page.getByRole('button', { name: 'Reopen results' });
  await page.getByLabel('Reason').fill('   ');
  await reopen.click();
  await expect(page.getByText('Enter a reason for reopening the results.')).toBeVisible();
  expect(sent).toEqual([]);
  await page.getByLabel('Reason').fill('Late protest');
  await reopen.click();
  await expect(page.getByText('A protest is still open.')).toBeVisible();
  refused = false;
  await page.getByLabel('Reason').fill(' Late protest ');
  await reopen.click();
  await expect(page.getByText('Results reopened. They stay public as provisional.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem')).toHaveText([
    /Snapshot 2 reopened · Reason: Late protest\s*Another staff member · Apr 7, 2030, 9:00/,
  ]);
  const request = { target_wave: 'fixture-wave', expected_version: 4, reopen_reason: 'Late protest' };
  expect(sent).toEqual([request, request]);
  await expect(page.getByText('New timing arrived after sign-off.')).toHaveCount(0);
  await expect(page.getByText('Signed off and locked.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reopen results' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  await expect(page.getByText('The wave changed after these results were released.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Wave review' })).toHaveAttribute('href', '/time/fixture-wave/review');
});

test('results that are unreleased or out of date can’t be signed', async ({ page }) => {
  const state = await open(page, { released: null, current: false, categories: [], changes: [], changeCount: 0 });
  const signOff = page.getByRole('button', { name: 'Sign off results' });
  await expect(page.getByText('These results haven’t been released.')).toBeVisible();
  await expect(signOff).toHaveCount(0);
  state.released = 2;
  await page.reload();
  await expect(page.getByText('The wave changed after these results were released.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Wave review' })).toHaveAttribute('href', '/time/fixture-wave/review');
  await expect(signOff).toHaveCount(0);
});

test('a refused or unconfirmed sign-off says what happened', async ({ page }) => {
  await open(page);
  let reply: { status: number; json: object } = { status: 400, json: { code: 'P0015', message: 'changed' } };
  await page.route('**/rest/v1/rpc/sign_off_wave', (route) => route.fulfill(reply));
  const sign = async () => {
    await page.getByRole('button', { name: 'Sign off results' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
  };
  await sign();
  await expect(page.getByText('The results or the sign-off changed.')).toBeVisible();
  reply = { status: 500, json: { code: 'XX000', message: 'private detail' } };
  await sign();
  await expect(page.getByText('Couldn’t confirm the change.')).toBeVisible();
  await expect(page.getByText('private detail')).toHaveCount(0);
  reply = { status: 400, json: { code: '55000', message: 'A protest is still open.' } };
  await sign();
  await expect(page.getByText('A protest is still open.')).toBeVisible();
  reply = { status: 400, json: { code: '22023', message: 'That snapshot is not current.' } };
  await sign();
  await expect(page.getByText('That snapshot is not current.')).toBeVisible();
  reply = { status: 403, json: { code: '42501', message: 'Only an official can sign off.' } };
  await sign();
  await expect(page.getByText('Only an official can sign off.')).toBeVisible();
});

test('an unconfirmed sign-off is still explained when the page can’t refresh', async ({ page }) => {
  await open(page);
  await page.route('**/rest/v1/rpc/sign_off_wave', (route) => route.abort());
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ status: 500, json: { code: 'XX000', message: 'down' } }));
  await page.getByRole('button', { name: 'Sign off results' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
  await expect(page.getByText('Couldn’t load the results.')).toBeVisible();
  await expect(page.getByText('Couldn’t confirm the change.')).toBeVisible();
});

test('a result list that is empty, incomplete or from another snapshot can’t be signed', async ({ page }) => {
  await open(page);
  for (const reply of [
    { snapshotSeq: 2, results: [] },
    { snapshotSeq: 2, results: results.slice(1) },
    { snapshotSeq: 2, results: [...results, { ...results[0], bib: 999 }] },
    { snapshotSeq: 1, results },
    { status: 'preview', snapshotSeq: 2, results },
  ]) {
    await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({ json: { status: 'replayed', ...reply } }));
    await page.reload();
    await expect(page.getByText('Couldn’t load the full result list')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  }
});

test('a released wave with no riders has nothing to sign', async ({ page }) => {
  await open(page, { categories: [] });
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({ json: { status: 'replayed', snapshotSeq: 2, results: [] } }));
  await page.reload();
  await expect(page.getByText('This wave has no riders, so there is nothing to sign off.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
});

test('each category lists every rider by place, and a missing time stays on the row', async ({ page }) => {
  await open(page);
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({ json: {
    status: 'replayed', snapshotSeq: 2,
    results: [
      { bib: 102, place: 2, status: 'OK', elapsedMs: null },
      { bib: 101, place: 1, status: 'OK', elapsedMs: 9_000_000, groupElapsedMs: 61_000 },
      { bib: 201, place: null, status: 'DNS', elapsedMs: null },
    ],
  } }));
  await page.reload();
  await expect(page.getByText('2 finishers')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results for Women 3' }).getByRole('listitem')).toHaveText([
    'Place 1 · Bib 101 · 0:01:01',
    'Place 2 · Bib 102 · No measured time',
  ]);
  await expect(page.getByText('0 finishers · 1 DNS')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results for Women 4' }).getByRole('listitem')).toHaveText(['DNS · Bib 201']);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toBeVisible();
});

test('the lock names who signed, and stays quiet when that record is missing', async ({ page }) => {
  const state = await open(page, {
    official: 2,
    changes: [{ ...wave.changes[0], action: 'signed_off', mine: false, byAccount: true }],
  });
  await expect(page.getByText('Another staff member signed snapshot 2 on Apr 7, 2030')).toBeVisible();
  state.changes = [{ ...wave.changes[0], action: 'signed_off', mine: false, byAccount: false }];
  await page.reload();
  await expect(page.getByText('A system update signed snapshot 2 on Apr 7, 2030')).toBeVisible();
  state.changes = [{ ...wave.changes[0], action: 'released', mine: false, byAccount: true }];
  await page.reload();
  await expect(page.getByText('Signed off and locked.')).toBeVisible();
  await expect(page.getByText(/signed snapshot 2/)).toHaveCount(0);
});

test('sign-off stays hidden until the result list arrives', async ({ page }) => {
  await signInWithStaffTabs(page);
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ json: wave }));
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', async (route) => {
    await gate;
    await route.fulfill({ json: { status: 'replayed', snapshotSeq: 2, results } });
  });
  const listRequested = page.waitForRequest('**/api/waves/fixture-wave/freeze?snapshot=2');
  await page.goto('/official/fixture-wave/signoff');
  await listRequested;
  await expect(page.getByRole('status')).toHaveText('Loading the results…');
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  release();
  await expect(page.getByRole('button', { name: 'Sign off results' })).toBeVisible();
});

test('a failed load can be tried again', async ({ page }) => {
  await signInWithStaffTabs(page);
  let fail = true;
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => fail
    ? route.fulfill({ status: 500, json: { code: 'XX000', message: 'down' } })
    : route.fulfill({ json: wave }));
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({
    json: { status: 'replayed', snapshotSeq: 2, results },
  }));
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Couldn’t load the results. Check your connection.');
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Women 3 · Fixture Omnium')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign off results' })).toBeVisible();
});

test('a signed-out visitor is asked to sign in and sees no results @smoke', async ({ page }) => {
  let loads = 0;
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => {
    loads += 1;
    return route.fulfill({ json: wave });
  });
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByRole('heading', { name: 'Results sign-off' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to sign off results' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  expect(loads).toBe(0);
});

test('an unknown wave is refused the same way as a missing assignment', async ({ page }) => {
  await signInWithStaffTabs(page);
  let freezes = 0;
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({
    status: 400, json: { code: '22P02', message: 'invalid input syntax for type uuid' },
  }));
  await page.route('**/api/waves/**/freeze**', (route) => {
    freezes += 1;
    return route.fulfill({ status: 500, json: {} });
  });
  await page.goto('/official/not-a-uuid/signoff');
  await expect(page.getByText('Only an official assigned to this event can sign off its results.')).toBeVisible();
  await expect(page.getByText('invalid input syntax')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  expect(freezes).toBe(0);
});

test('someone who isn’t the event’s official sees no results', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ status: 403, json: { code: '42501', message: 'denied' } }));
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByText('Only an official assigned to this event can sign off its results.')).toBeVisible();
});

test('the result list is the released snapshot, read with the staff token @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ json: { ...wave, released: 7 } }));
  const seen: { snapshot: string | null; authorization: string | undefined }[] = [];
  await page.route('**/api/waves/fixture-wave/freeze**', (route) => {
    const url = new URL(route.request().url());
    seen.push({ snapshot: url.searchParams.get('snapshot'), authorization: route.request().headers().authorization });
    return route.fulfill({ json: { status: 'replayed', snapshotSeq: 7, results } });
  });
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByRole('button', { name: 'Sign off results' })).toBeVisible();
  expect(seen.length).toBeGreaterThan(0);
  for (const request of seen) expect(request).toEqual({ snapshot: '7', authorization: 'Bearer fixture-staff-token' });

  const sent: unknown[] = [];
  await page.route('**/rest/v1/rpc/sign_off_wave', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Sign off results' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
  await expect(page.getByText('Results signed off.')).toBeVisible();
  expect(sent).toEqual([{ target_wave: 'fixture-wave', release_snapshot: 7, expected_version: 4 }]);
});

test('an unreleased wave does not load the result list', async ({ page }) => {
  await signInWithStaffTabs(page);
  let freezes = 0;
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({
    json: { ...wave, released: null },
  }));
  await page.route('**/api/waves/**/freeze**', (route) => {
    freezes += 1;
    return route.fulfill({ status: 500, json: { message: 'private detail' } });
  });
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByText('These results haven’t been released.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Women 3' })).toHaveCount(0);
  await expect(page.getByText('private detail')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  expect(freezes).toBe(0);
});

test('a refused result list blocks sign-off and hides the server detail', async ({ page }) => {
  await open(page);
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({
    status: 500, json: { message: 'private detail' },
  }));
  await page.reload();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Couldn’t load the full result list, so sign-off isn’t available. Reload the page to try again.');
  await expect(page.getByText('private detail')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Women 3' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
});

test('a result list that fails to arrive can be tried again', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ json: wave }));
  let fail = true;
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => fail
    ? route.abort()
    : route.fulfill({ json: { status: 'replayed', snapshotSeq: 2, results } }));
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Couldn’t load the results. Check your connection.');
  await expect(page.getByText('Couldn’t load the full result list')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Sign off results' })).toBeVisible();
});

test('a replay without a result list is a failed load', async ({ page }) => {
  await open(page);
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({
    json: { status: 'replayed', snapshotSeq: 2 },
  }));
  await page.reload();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Couldn’t load the results. Check your connection.');
  await expect(page.getByText('Couldn’t load the full result list')).toHaveCount(0);
  await expect(page.getByText('nothing to sign off')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
});

test('places that tie stay in bib order, and rulings are counted in a fixed order', async ({ page }) => {
  await open(page, { categories: [{ name: 'Women 3', bibs: [101, 102, 103, 104, 105] }] });
  await page.route('**/api/waves/fixture-wave/freeze?snapshot=2', (route) => route.fulfill({ json: {
    status: 'replayed', snapshotSeq: 2,
    results: [
      { bib: 105, place: null, status: 'DNS', elapsedMs: null },
      { bib: 102, place: 1, status: 'OK', elapsedMs: 5_000 },
      { bib: 104, place: null, status: 'DNS', elapsedMs: null },
      { bib: 101, place: 1, status: 'DNF', elapsedMs: null },
      { bib: 103, place: null, status: 'DQ', elapsedMs: null },
    ],
  } }));
  await page.reload();
  await expect(page.getByText('1 finisher · 1 DNF · 2 DNS · 1 DQ')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results for Women 3' }).getByRole('listitem')).toHaveText([
    'Place 1 · Bib 101',
    'Place 1 · Bib 102 · 0:00:05',
    'DQ · Bib 103',
    'DNS · Bib 104',
    'DNS · Bib 105',
  ]);
});

test('signing off sends one request and says while it is saving', async ({ page }) => {
  await open(page);
  let calls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/rest/v1/rpc/sign_off_wave', async (route) => {
    calls += 1;
    await gate;
    await route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Sign off results' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
  const saving = page.getByRole('button', { name: 'Signing off…' });
  await expect(saving).toBeDisabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls).toBe(1);
  release();
  await expect(page.getByText('Results signed off.')).toBeVisible();
  expect(calls).toBe(1);
});

test('reopening sends one request, then the results can be signed again', async ({ page }) => {
  const state = await open(page, { official: 2 });
  await expect(page.getByText('Signed off and locked.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign off results' })).toHaveCount(0);
  let calls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/rest/v1/rpc/reopen_wave', async (route) => {
    calls += 1;
    await gate;
    state.official = null;
    await route.fulfill({ status: 204 });
  });
  await page.getByLabel('Reason').fill('Late protest');
  await page.getByRole('button', { name: 'Reopen results' }).click();
  await expect(page.getByRole('button', { name: 'Reopening…' })).toBeDisabled();
  await expect(page.getByLabel('Reason')).toBeDisabled();
  expect(calls).toBe(1);
  release();
  await expect(page.getByText('Results reopened. They stay public as provisional.')).toBeVisible();
  await expect(page.getByText('Signed off and locked.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reopen results' })).toHaveCount(0);
  await expect(page.getByText('Check the results and settle any protests.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign off results' })).toBeEnabled();
});

test('results stay hidden while staff sign-in is checked', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-expired-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) - 60,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  let releaseSignIn = () => {};
  const held = new Promise<void>((resolve) => { releaseSignIn = resolve; });
  let loads = 0;
  await page.route('**/auth/v1/token**', async (route) => {
    await held;
    await route.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } });
  });
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => {
    loads += 1;
    return route.fulfill({ json: wave });
  });
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Checking staff sign-in…');
  await expect(page.getByText('Women 3 · Fixture Omnium')).toHaveCount(0);
  expect(loads).toBe(0);
  releaseSignIn();
  await expect(page.getByRole('link', { name: 'Sign in to sign off results' })).toHaveAttribute('href', '/sign-in');
  expect(loads).toBe(0);
});

test('the change log shows what changed, who changed it, when, and why', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await open(page, { changeCount: 250, changes: [
    { ...wave.changes[0], id: 3, action: 'crossing', reason: 'Wrong rider', mine: true, before: { bib: 101, deleted: false }, after: { bib: 101, deleted: true } },
    { ...wave.changes[0], id: 2, action: 'gun_time', byAccount: false, before: { gun_ms: 1_901_808_000_000 }, after: { gun_ms: 1_901_808_000_250 } },
    ...wave.changes,
  ] });
  await expect(page.getByText('Showing the newest 3 of 250.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem')).toHaveText([
    /Crossing removed for bib 101 · Reason: Wrong rider\s*You · Apr 7, 2030, 9:00/,
    /Gun time changed from 9:00:00\.000\sAM to 9:00:00\.250\sAM\s*A system update/,
    /Snapshot 2 released\s*Another staff member/,
  ]);
  await expect(page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem').nth(1)).not.toContainText('Reason:');
  await expect(page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem').nth(2)).not.toContainText('Reason:');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('the change log stays empty until results are first released', async ({ page }) => {
  await open(page, { released: null, current: false, categories: [], changes: [], changeCount: 0 });
  await expect(page.getByRole('heading', { name: 'Changes since release' })).toBeVisible();
  await expect(page.getByText('No changes yet. The log starts when the results are first released.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Changes since release' })).toHaveCount(0);
  await expect(page.getByText('Showing the newest')).toHaveCount(0);
});

test('a ruling or gun time on the sign-off log names where it came from @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const base = wave.changes[0];
  await open(page, { changeCount: 4, changes: [
    { ...base, id: 4, action: 'ruling', reason: 'Video review', mine: true, before: { kind: 'dq', source: 'judge' }, after: { bib: 101, kind: 'dq', source: 'video' } },
    { ...base, id: 3, action: 'ruling', reason: null, mine: false, byAccount: true, before: { kind: 'dq', source: 'judge' }, after: { bib: 101, kind: 'dnf', source: 'timer' } },
    { ...base, id: 2, action: 'gun_time', reason: null, mine: false, byAccount: false, before: { gun_ms: 1_901_808_000_000, source: 'radio' }, after: { gun_ms: 1_901_808_000_000, source: 'starter_phone' } },
    { ...base, id: 1, action: 'gun_time', reason: null, mine: false, byAccount: false, before: { gun_ms: 1_901_808_000_000, source: 'radio' }, after: { gun_ms: 1_901_808_000_250, source: 'starter_phone' } },
  ] });
  await expect(page.getByText('Showing the newest')).toHaveCount(0);
  const items = page.getByRole('list', { name: 'Changes since release' }).getByRole('listitem');
  await expect(items).toHaveText([
    /Bib 101: DQ, source changed from the judge to video · Reason: Video review\s*You · Apr 7, 2030, 9:00/,
    /Bib 101: DQ changed to DNF, source changed from the judge to the timer\s*Another staff member · Apr 7, 2030, 9:00/,
    /Gun time 9:00:00\.000\sAM, source changed from radio to the starter’s phone\s*A system update · Apr 7, 2030, 9:00/,
    /Gun time changed from 9:00:00\.000\sAM to 9:00:00\.250\sAM, source changed from radio to the starter’s phone\s*A system update · Apr 7, 2030, 9:00/,
  ]);
  await expect(items.nth(1)).not.toContainText('Reason:');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
