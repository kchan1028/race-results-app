// @covers src/app/official/**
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
  await expect(page.getByText('1 finisher · 1 DNF')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results for Women 3' }).getByRole('listitem')).toHaveText(['Place 1 · Bib 102 · 1:00:00', 'DNF · Bib 101']);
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
  await page.getByRole('dialog').getByRole('button', { name: 'Go back' }).click();
  expect(sent).toEqual([]);
  await signOff.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
  await expect(page.getByText('Results signed off.')).toBeVisible();
  await expect(page.getByText('You signed snapshot 2 on Apr 7, 2030')).toBeVisible();
  await expect(signOff).toHaveCount(0);
  expect(sent).toEqual([{ target_wave: 'fixture-wave', release_snapshot: 2, expected_version: 4 }]);
});

test('reopening needs a reason', async ({ page }) => {
  const state = await open(page, { official: 2, current: false });
  await expect(page.getByText('New timing arrived after sign-off.')).toBeVisible();
  let sent: unknown;
  await page.route('**/rest/v1/rpc/reopen_wave', (route) => {
    sent = route.request().postDataJSON();
    state.official = null;
    state.changes = [{ ...wave.changes[0], id: 3, action: 'reopened', reason: 'Late protest', before: { snapshot: 2 }, after: null }];
    return route.fulfill({ status: 204 });
  });
  const reopen = page.getByRole('button', { name: 'Reopen results' });
  await page.getByLabel('Reason').fill('   ');
  await reopen.click();
  await expect(page.getByText('Enter a reason for reopening the results.')).toBeVisible();
  expect(sent).toBeUndefined();
  await page.getByLabel('Reason').fill(' Late protest ');
  await reopen.click();
  await expect(page.getByText('Results reopened. They stay public as provisional.')).toBeVisible();
  expect(sent).toEqual({ target_wave: 'fixture-wave', expected_version: 4, reopen_reason: 'Late protest' });
});

test('results that are unreleased or out of date can’t be signed', async ({ page }) => {
  const state = await open(page, { released: null, current: false, categories: [], changes: [], changeCount: 0 });
  const signOff = page.getByRole('button', { name: 'Sign off results' });
  await expect(page.getByText('These results haven’t been released.')).toBeVisible();
  await expect(signOff).toHaveCount(0);
  state.released = 2;
  await page.reload();
  await expect(page.getByText('The wave changed after these results were released.')).toBeVisible();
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

test('someone who isn’t the event’s official sees no results', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_wave_sign_off', (route) => route.fulfill({ status: 403, json: { code: '42501', message: 'denied' } }));
  await page.goto('/official/fixture-wave/signoff');
  await expect(page.getByText('Only an official assigned to this event can sign off its results.')).toBeVisible();
});
