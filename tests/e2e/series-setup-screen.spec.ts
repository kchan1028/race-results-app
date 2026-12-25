// @covers src/app/admin/events/series/**
import { expect, test, type Page } from '@playwright/test';

type Setup = { organization_id: string; organization_name: string; series: object[] }[];

const spring = {
  id: 'spring', name: 'Spring Series', version: 4, points: [{ place: 1, points: 20 }, { place: 3, points: 15 }],
  tie_breaks: ['best last result'], events: [{ id: 'hills', multiplier: 2 }],
};

async function open(page: Page, setup: () => Setup) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-token', refresh_token: 'fixture-refresh',
    expires_at: Math.floor(Date.now() / 1000) + 3_600,
    user: { id: 'fixture-admin', email: 'admin@example.test' },
  })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['events'] }));
  await page.route('**/rest/v1/rpc/list_my_series_setup', (route) => route.fulfill({ json: setup() }));
  await page.goto('/admin/events/series');
}

test('an organizer creates a series, and a retry after a failed save keeps the same series', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  let series: object[] = [];
  const writes: { target_series: string }[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (writes.length === 1) return route.abort();
    series = [{ ...spring, id: body.target_series, name: body.series_name }];
    return route.fulfill({ status: 204 });
  });
  // The club list comes back in another order after the save, as it does when a club is renamed.
  const other = { organization_id: 'other', organization_name: 'Other Club', series: [] };
  await open(page, () => {
    const club = { organization_id: 'club', organization_name: 'Fixture Club', series };
    return series.length ? [other, club] : [club, other];
  });

  await page.getByLabel('Series name').fill('  Summer Series ');
  await page.getByLabel('Points for each place').fill('20,,15');
  const save = page.getByRole('button', { name: 'Save series' });
  await save.click();
  await expect(page.getByText('Error: enter whole numbers from 0 to 10,000, separated by commas.')).toBeVisible();
  await expect(page.getByLabel('Points for each place')).toBeFocused();
  expect(writes).toEqual([]);

  await page.getByLabel('Points for each place').fill('20, 17,15,');
  await save.click();
  await expect(page.getByText('Couldn’t confirm the save. Check your connection and save again.')).toBeVisible();
  await expect(page.getByLabel('Series name')).toHaveValue('  Summer Series ');
  await save.click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes[1]).toEqual({
    target_organization: 'club', target_series: writes[0].target_series, series_name: 'Summer Series',
    place_points: [20, 17, 15], tie_break_rules: ['most wins', 'best last result'],
    member_events: [], expected_version: 0,
  });
  await expect(page.getByLabel('Club')).toHaveValue('club');
  await expect(page.getByLabel('Series to set up')).toHaveValue(writes[0].target_series);
  await expect(page.getByRole('link', { name: 'View public standings' }))
    .toHaveAttribute('href', `/series/${writes[0].target_series}/standings`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: test.info().outputPath('series-phone.png'), fullPage: true });
});

test('an existing series loads its setup, and a new one starts empty with a new id', async ({ page }) => {
  const writes: { target_series: string; place_points: number[]; member_events: object[] }[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [spring] }]);

  await expect(page.getByLabel('Series name')).toHaveValue('Spring Series');
  // The gap at 2nd place stays a gap, so 3rd keeps its points.
  await expect(page.getByLabel('Points for each place')).toHaveValue('20, 0, 15');
  await expect(page.getByLabel('Break ties by')).toHaveValue('3');

  // Saving other changes keeps the series' events.
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes[0]).toMatchObject({ target_series: 'spring', member_events: spring.events, expected_version: 4 });

  await page.getByLabel('Series to set up').selectOption({ label: 'New series' });
  await expect(page.getByLabel('Series name')).toHaveValue('');
  await page.getByLabel('Series name').fill('Autumn Series');
  await page.getByLabel('Points for each place').fill('5');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1].target_series).toMatch(/^[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Dark mode' }).click();
  await page.screenshot({ path: test.info().outputPath('series-desktop-dark.png'), fullPage: true });
});

test('unsaved edits survive a sign-in refresh, and the series cannot be switched during a save', async ({ page }) => {
  let latest = spring;
  let finishSave = () => {};
  const held = new Promise<void>((resolve) => { finishSave = resolve; });
  const writes: object[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', async (route) => {
    writes.push(route.request().postDataJSON());
    await held;
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [latest] }]);
  await page.getByLabel('Series name').fill('My unsaved name');
  latest = { ...spring, name: 'Someone else’s edit', version: 5 };
  const reloaded = page.waitForResponse('**/rest/v1/rpc/list_my_series_setup');
  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('sb-127-auth-token')!);
    new BroadcastChannel('sb-127-auth-token').postMessage({
      event: 'TOKEN_REFRESHED', session: { ...session, access_token: 'refreshed-token' },
    });
  });
  await (await reloaded).finished();
  await expect(page.getByLabel('Series name')).toHaveValue('My unsaved name');

  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByLabel('Series to set up')).toBeDisabled();
  finishSave();
  await expect(page.getByText('Series saved.')).toBeVisible();
  await expect(page.getByLabel('Series to set up')).toBeEnabled();
  expect(writes).toMatchObject([{ series_name: 'My unsaved name', expected_version: 4 }]);
});

test('a saved series whose list does not load asks for a reload before more changes', async ({ page }) => {
  await page.route('**/rest/v1/rpc/save_series_setup', async (route) => {
    await page.route('**/rest/v1/rpc/list_my_series_setup', (list) => list.fulfill({ status: 500, json: {} }));
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [] }]);
  await page.getByLabel('Series name').fill('New series');
  await page.getByLabel('Points for each place').fill('20');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved, but the list didn’t load. Reload the page to continue.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save series' })).toHaveCount(0);
});

test('a save based on an older setup asks the organizer to reload', async ({ page }) => {
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => route.fulfill({
    status: 400, json: { code: 'P0016', message: 'This series changed. Reload it before saving.' },
  }));
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [spring] }]);
  await page.getByLabel('Series name').fill('Renamed series');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('This series changed after you opened it. Reload the page, then make your change again.')).toBeVisible();
  await expect(page.getByLabel('Series name')).toHaveValue('Renamed series');
});

test('someone without organizer access cannot set up a series', async ({ page }) => {
  await open(page, () => []);
  await expect(page.getByText('You need event owner or club admin access to set up a series.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save series' })).toHaveCount(0);
});
