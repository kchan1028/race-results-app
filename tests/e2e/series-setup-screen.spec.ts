// @covers src/app/admin/events/series/**
// @covers src/app/help/**
// @covers src/content/help.ts
import { expect, test, type Page } from '@playwright/test';

const events = [
  { id: 'hills', name: 'Fixture Hills', event_date: '2030-04-06', series_id: null },
  { id: 'streets', name: 'Fixture Streets', event_date: '2030-04-07', series_id: null },
  { id: 'taken', name: 'Fixture Twilight', event_date: '2030-05-02', series_id: 'other-series' },
];
const spring = {
  id: 'spring', name: 'Spring Series', version: 4, points: [{ place: 1, points: 20 }, { place: 3, points: 15 }],
  tie_breaks: ['best last result'], events: [{ id: 'hills', multiplier: 2 }],
};

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-token', refresh_token: 'fixture-refresh',
    expires_at: Math.floor(Date.now() / 1000) + 3_600,
    user: { id: 'fixture-admin', email: 'admin@example.test' },
  })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['events'] }));
}

async function open(page: Page, setup: () => object[]) {
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_series_setup', (route) => route.fulfill({
    json: setup().map((club) => ({ events: [], ...club })),
  }));
  await page.goto('/admin/events/series');
}

test('an organizer creates a series, and a retry after a failed save keeps the same series @smoke', async ({ page }) => {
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
  const other = { organization_id: 'other', organization_name: 'Other Club', series: [], events: [] };
  await open(page, () => {
    const club = { organization_id: 'club', organization_name: 'Fixture Club', series, events };
    return series.length ? [other, club] : [club, other];
  });

  await expect(page.getByLabel('Series name')).toBeVisible();
  await expect(page.getByLabel('Series to set up')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View public standings' })).toHaveCount(0);
  await page.getByLabel('Series name').fill('  Summer Series ');
  await expect(page.getByRole('checkbox', { name: /Fixture Twilight.*In another series/ })).toBeDisabled();
  await page.getByRole('checkbox', { name: /Fixture Hills/ }).check();
  await page.getByLabel('Points multiplier for Fixture Hills').fill('2');
  const save = page.getByRole('button', { name: 'Save series' });
  for (const points of ['20,,15', '10,000']) {
    await page.getByLabel('Points for each place').fill(points);
    await save.click();
    await expect(page.getByText('Error: enter whole numbers from 0 to 10000, separated by commas.')).toBeVisible();
    await expect(page.getByLabel('Points for each place')).toBeFocused();
  }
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
    member_events: [{ id: 'hills', multiplier: 2 }], expected_version: 0,
  });
  // The form shows the series the server sent back, including the gap at 2nd, not the text just typed.
  await expect(page.getByLabel('Series name')).toHaveValue('Summer Series');
  await expect(page.getByLabel('Points for each place')).toHaveValue('20, 0, 15');
  await expect(page.getByLabel('Break ties by')).toHaveValue('3');
  await expect(page.getByLabel('Club')).toHaveValue('club');
  await expect(page.getByLabel('Series to set up')).toHaveValue(writes[0].target_series);
  await expect(page.getByRole('link', { name: 'View public standings' }))
    .toHaveAttribute('href', `/series/${writes[0].target_series}/standings`);
  await expect(page.getByText('They appear once an event in the series is published.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('an existing series loads its setup, and a new one starts empty with a new id @smoke', async ({ page }) => {
  const writes: { target_series: string }[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.fulfill({ status: 204 });
    if (writes.length === 2) return route.abort();
    return route.fulfill({ status: 409, json: { code: '23505', message: 'An event can belong to only one series, once.' } });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [spring], events }]);

  await expect(page.getByLabel('Series name')).toHaveValue('Spring Series');
  await expect(page.getByLabel('Club')).toHaveCount(0);
  // The gap at 2nd place stays a gap, so 3rd keeps its points.
  await expect(page.getByLabel('Points for each place')).toHaveValue('20, 0, 15');
  await expect(page.getByLabel('Points for each place')).toHaveAttribute('aria-describedby', 'series-points-hint');
  await expect(page.getByText('Start with 1st place and separate each with a comma, such as 20, 17, 15.')).toBeVisible();
  const tieBreak = page.getByLabel('Break ties by');
  await expect(tieBreak.locator('option')).toHaveText([
    'Most wins, then best last result',
    'Best last result, then most wins',
    'Most wins',
    'Best last result',
    'None: tied riders share a place',
  ]);
  await expect(tieBreak).toHaveValue('3');
  await expect(tieBreak.locator('option:checked')).toHaveText('Best last result');
  await expect(page.getByRole('checkbox', { name: /Fixture Hills/ })).toBeChecked();
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toHaveValue('2');

  // Saving without changes keeps the series' events.
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes[0]).toMatchObject({ target_series: 'spring', place_points: [20, 0, 15], member_events: spring.events, expected_version: 4 });

  // Each new draft gets its own id, in case the one before it was saved without a reply.
  for (const [name, problem] of [
    ['Autumn Series', 'Couldn’t confirm the save. Check your connection and save again.'],
    ['Winter Series', 'One of these events is already in another series. Reload the page, then choose again.'],
  ]) {
    await page.getByLabel('Series to set up').selectOption('spring');
    await page.getByLabel('Series to set up').selectOption({ label: 'New series' });
    await expect(page.getByLabel('Series name')).toHaveValue('');
    await page.getByLabel('Series name').fill(name);
    await page.getByLabel('Points for each place').fill('5');
    await page.getByRole('button', { name: 'Save series' }).click();
    await expect(page.getByText(problem)).toBeVisible();
  }
  expect(new Set(writes.map((write) => write.target_series)).size).toBe(3);
  // Neither draft carries over the events of the series shown before it.
  expect(writes.slice(1)).toMatchObject([{ member_events: [] }, { member_events: [] }]);
});

test('unsaved edits survive a sign-in refresh, and the series cannot be switched during a save', async ({ page }) => {
  let latest = spring;
  const held = Promise.withResolvers<void>();
  const writes: object[] = [];
  const saveHeaders: string[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', async (route) => {
    writes.push(route.request().postDataJSON());
    saveHeaders.push(route.request().headers().authorization ?? '');
    await held.promise;
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [latest], events }]);
  await page.getByLabel('Series name').fill('My unsaved name');
  latest = { ...spring, name: 'Someone else’s edit', version: 5 };
  const reloaded = page.waitForResponse('**/rest/v1/rpc/list_my_series_setup');
  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('sb-127-auth-token')!);
    new BroadcastChannel('sb-127-auth-token').postMessage({
      event: 'TOKEN_REFRESHED', session: { ...session, access_token: 'refreshed-token' },
    });
  });
  const list = await reloaded;
  expect(list.request().headers().authorization).toBe('Bearer refreshed-token');
  await list.finished();
  await expect(page.getByLabel('Series name')).toHaveValue('My unsaved name');

  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByLabel('Series to set up')).toBeDisabled();
  held.resolve();
  await expect(page.getByText('Series saved.')).toBeVisible();
  await expect(page.getByLabel('Series to set up')).toBeEnabled();
  expect(writes).toMatchObject([{ series_name: 'My unsaved name', expected_version: 4 }]);
  expect(saveHeaders).toEqual(['Bearer refreshed-token']);
});

test('a saved series whose list does not load asks for a reload before more changes', async ({ page }) => {
  await page.route('**/rest/v1/rpc/save_series_setup', async (route) => {
    await page.route('**/rest/v1/rpc/list_my_series_setup', (list) => list.fulfill({ status: 500, json: {} }));
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [], events: [] }]);
  await page.getByLabel('Series name').fill('New series');
  await page.getByLabel('Points for each place').fill('20');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved, but the list didn’t load. Reload the page to continue.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save series' })).toHaveCount(0);
});

test('a save based on an older setup asks the organizer to reload', async ({ page }) => {
  const writes: object[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { code: 'P0016', message: 'This series changed. Reload it before saving.' } });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [spring], events }]);
  await page.getByLabel('Series name').fill('Renamed series');
  await page.getByLabel('Points multiplier for Fixture Hills').fill('3');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('This series changed after you opened it. Reload the page, then make your change again.')).toBeVisible();
  await expect(page.getByLabel('Series name')).toHaveValue('Renamed series');
  expect(writes).toMatchObject([{ expected_version: 4, member_events: [{ id: 'hills', multiplier: 3 }] }]);
});

test('someone without organizer access cannot set up a series @smoke', async ({ page }) => {
  await open(page, () => []);
  await expect(page.getByText('You need event owner or club admin access to set up a series.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save series' })).toHaveCount(0);
});

test('a signed-out visitor is sent to sign in, and the page help starts at who can see the event @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/admin/events/series');
  await expect(page).toHaveTitle('Series · Race Results App');
  await expect(page.getByRole('heading', { level: 1, name: 'Series' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to set up a series' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByLabel('Series name')).toHaveCount(0);

  await page.locator('summary', { hasText: 'Help for this page' }).click();
  const help = page.getByRole('complementary', { name: 'Help for Series' });
  await expect(help).toContainText('This page sets a series\' name, points, tie-break rules and events.');
  await expect(help.getByRole('listitem').filter({ hasText: 'Enter the points for each place, starting with 1st, and choose how to break ties.' })).toBeVisible();
  await expect(help.getByRole('listitem').filter({ hasText: 'Choose the events, and a multiplier for any that count more than once.' })).toBeVisible();
  await expect(help.getByRole('listitem').filter({ hasText: 'Save the series, then check the public standings.' })).toBeVisible();
  await expect(help.getByRole('listitem').filter({ hasText: 'Women 3 and W3 count as two categories.' })).toBeVisible();
  await expect(help.getByRole('listitem').filter({ hasText: 'Give every rider a licence number at import.' })).toBeVisible();
  await expect(help.getByRole('listitem').filter({ hasText: 'Only results you have released count.' })).toBeVisible();
  await help.getByRole('button', { name: 'Category', exact: true }).click();
  await expect(page.getByText('A group of riders who compete against each other')).toBeVisible();
  await page.getByRole('button', { name: 'Guide me' }).click();
  const guide = page.getByRole('dialog', { name: 'Set who can see it' });
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('Job 4 of 7');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the form stays hidden while sign-in is checked', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-expired-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) - 60,
    user: { id: 'fixture-admin', aud: 'authenticated' },
  })));
  let requested = false;
  let releaseSignIn = () => {};
  const signInHeld = new Promise<void>((resolve) => { releaseSignIn = resolve; });
  await page.route('**/auth/v1/token**', async (route) => {
    requested = true;
    await signInHeld;
    await route.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } });
  });
  await page.goto('/admin/events/series');
  await expect.poll(() => requested).toBe(true);
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Checking staff sign-in…');
  await expect(page.getByLabel('Series name')).toHaveCount(0);
  releaseSignIn();
  await expect(page.getByRole('link', { name: 'Sign in to set up a series' })).toHaveAttribute('href', '/sign-in');
});

test('the form stays hidden while the series list is loading, and after it fails', async ({ page }) => {
  await signIn(page);
  let releaseList = () => {};
  const listHeld = new Promise<void>((resolve) => { releaseList = resolve; });
  await page.route('**/rest/v1/rpc/list_my_series_setup', async (route) => {
    await listHeld;
    await route.fulfill({ status: 500, json: {} });
  });
  await page.goto('/admin/events/series');
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Loading your series…');
  await expect(page.getByLabel('Series name')).toHaveCount(0);
  releaseList();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Couldn’t load your series. Reload to try again.');
  await expect(page.getByRole('button', { name: 'Save series' })).toHaveCount(0);
});

test('switching clubs loads that club’s series, and the chosen tie-break is what gets saved', async ({ page }) => {
  const hills = {
    id: 'hills', name: 'Hill Series', version: 2,
    points: [{ place: 1, points: 10 }, { place: 2, points: 0 }, { place: 4, points: 10000 }],
    tie_breaks: ['best last result', 'most wins'], events: [{ id: 'climb', multiplier: 1 }],
  };
  const streets = {
    id: 'streets', name: 'Street Series', version: 1,
    points: [{ place: 1, points: 5 }], tie_breaks: [] as string[], events: [],
  };
  const writes: object[] = [];
  let stale = true;
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    if (stale) return route.fulfill({ status: 400, json: { code: 'P0016', message: 'This series changed. Reload it before saving.' } });
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [
    { organization_id: 'club', organization_name: 'Fixture Club', series: [hills, spring] },
    { organization_id: 'other', organization_name: 'Other Club', series: [streets] },
  ]);

  await expect(page.getByLabel('Points for each place')).toHaveValue('10, 0, 0, 10000');
  await expect(page.getByLabel('Break ties by')).toHaveValue('1');
  await page.getByLabel('Series to set up').selectOption('spring');
  await expect(page.getByLabel('Series name')).toHaveValue('Spring Series');
  await expect(page.getByLabel('Points for each place')).toHaveValue('20, 0, 15');
  await expect(page.getByLabel('Break ties by')).toHaveValue('3');
  await page.getByLabel('Series to set up').selectOption('hills');
  await expect(page.getByLabel('Series name')).toHaveValue('Hill Series');
  await expect(page.getByLabel('Points for each place')).toHaveValue('10, 0, 0, 10000');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('This series changed after you opened it. Reload the page, then make your change again.')).toBeVisible();

  await page.getByLabel('Club').selectOption('other');
  await expect(page.getByText('This series changed after you opened it. Reload the page, then make your change again.')).toHaveCount(0);
  await expect(page.getByLabel('Series name')).toHaveValue('Street Series');
  await expect(page.getByLabel('Points for each place')).toHaveValue('5');
  await expect(page.getByLabel('Break ties by')).toHaveValue('4');

  stale = false;
  await page.getByLabel('Break ties by').selectOption('1');
  await page.getByLabel('Points for each place').fill('0 10000');
  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes).toEqual([{
    target_organization: 'other', target_series: 'streets', series_name: 'Street Series',
    place_points: [0, 10000], tie_break_rules: ['best last result', 'most wins'],
    member_events: [], expected_version: 1,
  }]);
  await expect(page.getByLabel('Club')).toHaveValue('other');
});

test('points outside whole numbers from 0 to 10000, and a blank name, are not saved', async ({ page }) => {
  const writes: { target_series: string; place_points: number[]; tie_break_rules: string[]; series_name: string }[] = [];
  let series: object[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    series = [{
      id: body.target_series, name: body.series_name, version: 1,
      points: body.place_points.map((value: number, index: number) => ({ place: index + 1, points: value })),
      tie_breaks: body.tie_break_rules, events: [],
    }];
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series }]);
  const name = page.getByLabel('Series name');
  const points = page.getByLabel('Points for each place');
  const save = page.getByRole('button', { name: 'Save series' });

  await name.fill('Range Series');
  await points.fill('');
  await save.click();
  await expect(points).toHaveJSProperty('validity.valueMissing', true);
  expect(writes).toEqual([]);

  await name.fill('   ');
  await points.fill('20');
  await save.click();
  await expect(name).toHaveJSProperty('validity.patternMismatch', true);
  expect(writes).toEqual([]);

  await name.fill('Range Series');
  for (const value of ['   ', '10001', '1.5', '01', '-1', Array.from({ length: 201 }, () => '1').join(',')]) {
    await points.fill(value);
    await save.click();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Error: enter whole numbers from 0 to 10000, separated by commas.');
    await expect(points).toHaveAttribute('aria-invalid', 'true');
    await expect(points).toHaveAttribute('aria-describedby', 'series-points-hint series-points-error');
    await expect(points).toBeFocused();
  }
  expect(writes).toEqual([]);

  await points.fill('20 17');
  await save.click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect(points).toHaveAttribute('aria-invalid', 'false');
  await expect(points).toHaveAttribute('aria-describedby', 'series-points-hint');
  expect(writes).toMatchObject([{ series_name: 'Range Series', place_points: [20, 17], tie_break_rules: ['most wins', 'best last result'], expected_version: 0 }]);

  // 200 places is the last schedule the form accepts, and a second save uses the version the reload returned.
  const secondSave = page.waitForResponse('**/rest/v1/rpc/save_series_setup');
  await page.getByLabel('Break ties by').selectOption({ label: 'None: tied riders share a place' });
  await points.fill(Array.from({ length: 200 }, () => '1').join(','));
  await save.click();
  await secondSave;
  expect(writes[1]).toMatchObject({
    target_series: writes[0].target_series,
    series_name: 'Range Series',
    place_points: Array.from({ length: 200 }, () => 1),
    tie_break_rules: [],
    expected_version: 1,
  });
});

test('the form shows Saving… and blocks a club change until the save finishes', async ({ page }) => {
  const held = Promise.withResolvers<void>();
  await page.route('**/rest/v1/rpc/save_series_setup', async (route) => {
    await held.promise;
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [
    { organization_id: 'club', organization_name: 'Fixture Club', series: [spring], events },
    { organization_id: 'other', organization_name: 'Other Club', series: [] },
  ]);
  await page.getByRole('button', { name: 'Save series' }).click();
  const saving = page.getByRole('button', { name: 'Saving…' });
  await expect(saving).toBeDisabled();
  await expect(page.getByLabel('Series name')).toBeDisabled();
  await expect(page.getByLabel('Points for each place')).toBeDisabled();
  await expect(page.getByLabel('Break ties by')).toBeDisabled();
  await expect(page.getByLabel('Club')).toBeDisabled();
  await expect(page.getByLabel('Series to set up')).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /Fixture Hills/ })).toBeDisabled();
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /Fixture Streets/ })).toBeDisabled();
  held.resolve();
  await expect(page.getByRole('button', { name: 'Save series' })).toBeEnabled();
  await expect(page.getByLabel('Club')).toBeEnabled();
  await expect(page.getByRole('checkbox', { name: /Fixture Hills/ })).toBeEnabled();
  await expect(page.getByRole('checkbox', { name: /Fixture Streets/ })).toBeEnabled();
  await expect(page.getByText('Series saved.')).toBeVisible();
});

test('the organizer chooses which events count, and a multiplier outside 1 to 10 is not saved @smoke', async ({ page }) => {
  const writes: object[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  // The save moves the series from Hills to Streets, so the list loaded afterwards shows that.
  await open(page, () => {
    const saved = writes.length > 0;
    return [{
      organization_id: 'club', organization_name: 'Fixture Club',
      series: [saved ? { ...spring, version: 5, events: [{ id: 'streets', multiplier: 4 }] } : spring],
      events: [
        { id: 'hills', name: 'Fixture Hills', event_date: '2030-04-06', series_id: saved ? null : 'spring' },
        { id: 'streets', name: 'Fixture Streets', event_date: '2030-04-07', series_id: saved ? 'spring' : null },
        { id: 'taken', name: 'Fixture Twilight', event_date: '2030-05-02', series_id: 'other-series' },
      ],
    }];
  });

  const hills = page.getByRole('checkbox', { name: /Fixture Hills/ });
  const streets = page.getByRole('checkbox', { name: /Fixture Streets/ });
  await expect(page.getByRole('group', { name: 'Events in this series' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create an event' })).toHaveCount(0);
  await expect(hills).toBeEnabled();
  await expect(hills).toBeChecked();
  await expect(hills).toHaveAccessibleName(/2030-04-06/);
  await expect(hills).not.toHaveAccessibleName(/In another series/);
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toHaveValue('2');
  await expect(streets).toBeEnabled();
  await expect(streets).not.toBeChecked();
  await expect(page.getByLabel('Points multiplier for Fixture Streets')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /Fixture Twilight.*In another series/ })).toBeDisabled();

  await streets.check();
  const streetsMultiplier = page.getByLabel('Points multiplier for Fixture Streets');
  await expect(streetsMultiplier).toHaveValue('1');
  await hills.uncheck();
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toHaveCount(0);

  const save = page.getByRole('button', { name: 'Save series' });
  for (const [value, problem] of [
    ['0', 'rangeUnderflow'],
    ['11', 'rangeOverflow'],
    ['1.5', 'stepMismatch'],
    ['', 'valueMissing'],
  ] as const) {
    await streetsMultiplier.fill(value);
    await save.click();
    await expect(streetsMultiplier).toHaveJSProperty(`validity.${problem}`, true);
    await expect(streetsMultiplier).toBeFocused();
  }
  expect(writes).toEqual([]);

  await streetsMultiplier.fill('4');
  await save.click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes).toMatchObject([{
    target_series: 'spring', member_events: [{ id: 'streets', multiplier: 4 }], expected_version: 4,
  }]);

  await expect(streets).toBeChecked();
  await expect(streetsMultiplier).toHaveValue('4');
  await expect(hills).not.toBeChecked();

  // For a new series, the event just added is taken and the one just removed is free.
  await page.getByLabel('Series to set up').selectOption({ label: 'New series' });
  await expect(page.getByRole('checkbox', { name: /Fixture Streets.*In another series/ })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /Fixture Twilight.*In another series/ })).toBeDisabled();
  await expect(hills).toBeEnabled();
  await expect(hills).not.toBeChecked();
  await expect(streetsMultiplier).toHaveCount(0);
});

test('a club with no events offers a way to create one', async ({ page }) => {
  await open(page, () => [{ organization_id: 'club', organization_name: 'Fixture Club', series: [], events: [] }]);
  await expect(page.getByRole('group', { name: 'Events in this series' })).toBeVisible();
  await expect(page.getByText('No events yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create an event' })).toHaveAttribute('href', '/admin/events/new');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});

test('each series shows its own events, and another club replaces them', async ({ page }) => {
  const clubEvents = [
    { id: 'hills', name: 'Fixture Hills', event_date: '2030-04-06', series_id: 'hills-series' },
    { id: 'streets', name: 'Fixture Streets', event_date: '2030-04-07', series_id: 'streets-series' },
    { id: 'open', name: 'Fixture Open', event_date: '2030-04-08', series_id: null },
  ];
  const hillSeries = {
    id: 'hills-series', name: 'Hill Series', version: 2,
    points: [{ place: 1, points: 10 }], tie_breaks: ['most wins'],
    events: [{ id: 'hills', multiplier: 3 }, { id: 'open', multiplier: 1 }],
  };
  const streetSeries = {
    id: 'streets-series', name: 'Street Series', version: 1,
    points: [{ place: 1, points: 5 }], tie_breaks: [] as string[],
    events: [{ id: 'streets', multiplier: 4 }],
  };
  const otherSeries = {
    id: 'other-series', name: 'Other Series', version: 1,
    points: [{ place: 1, points: 8 }], tie_breaks: ['most wins'],
    events: [{ id: 'final', multiplier: 2 }],
  };
  const writes: object[] = [];
  await page.route('**/rest/v1/rpc/save_series_setup', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await open(page, () => [
    { organization_id: 'club', organization_name: 'Fixture Club', series: [hillSeries, streetSeries], events: clubEvents },
    {
      organization_id: 'other', organization_name: 'Other Club', series: [otherSeries],
      events: [{ id: 'final', name: 'Other Final', event_date: '2030-06-01', series_id: 'other-series' }],
    },
  ]);

  const hills = page.getByRole('checkbox', { name: /Fixture Hills/ });
  const streets = page.getByRole('checkbox', { name: /Fixture Streets/ });
  const openEvent = page.getByRole('checkbox', { name: /Fixture Open/ });
  await expect(hills).toBeChecked();
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toHaveValue('3');
  await expect(openEvent).toBeChecked();
  await expect(page.getByLabel('Points multiplier for Fixture Open')).toHaveValue('1');
  await expect(streets).toBeDisabled();
  await expect(streets).toHaveAccessibleName(/In another series/);

  await page.getByRole('button', { name: 'Save series' }).click();
  await expect(page.getByText('Series saved.')).toBeVisible();
  expect(writes).toMatchObject([{
    target_organization: 'club', target_series: 'hills-series', expected_version: 2,
    member_events: [{ id: 'hills', multiplier: 3 }, { id: 'open', multiplier: 1 }],
  }]);

  // Unchecking drops the multiplier field. Checking again starts from the saved multiplier.
  await page.getByLabel('Points multiplier for Fixture Hills').fill('9');
  await hills.uncheck();
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toHaveCount(0);
  await hills.check();
  await expect(page.getByLabel('Points multiplier for Fixture Hills')).toHaveValue('3');

  await page.getByLabel('Series to set up').selectOption('streets-series');
  await expect(page.getByLabel('Series name')).toHaveValue('Street Series');
  await expect(streets).toBeEnabled();
  await expect(streets).toBeChecked();
  await expect(page.getByLabel('Points multiplier for Fixture Streets')).toHaveValue('4');
  await expect(hills).toBeDisabled();
  await expect(hills).toHaveAccessibleName(/In another series/);
  await expect(openEvent).toBeEnabled();
  await expect(openEvent).not.toBeChecked();
  await expect(page.getByLabel('Points multiplier for Fixture Open')).toHaveCount(0);

  await page.getByLabel('Club').selectOption('other');
  await expect(page.getByLabel('Series name')).toHaveValue('Other Series');
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  const finalEvent = page.getByRole('checkbox', { name: /Other Final/ });
  await expect(finalEvent).toBeEnabled();
  await expect(finalEvent).toBeChecked();
  await expect(finalEvent).not.toHaveAccessibleName(/In another series/);
  await expect(page.getByLabel('Points multiplier for Other Final')).toHaveValue('2');
});

test('a long event name stays on the screen, and its multiplier sits under the name on a phone', async ({ page }) => {
  const name = `Fixture Hills ${'Championship'.repeat(6)}`;
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, () => [{
    organization_id: 'club', organization_name: 'Fixture Club', series: [spring],
    events: [{ id: 'hills', name, event_date: '2030-04-06', series_id: 'spring' }],
  }]);
  const choice = page.getByRole('checkbox', { name: new RegExp(name) });
  const multiplier = page.getByLabel(`Points multiplier for ${name}`);
  await expect(choice).toBeChecked();
  await expect(multiplier).toHaveValue('2');
  const phoneChoice = await choice.boundingBox();
  const phoneMultiplier = await multiplier.boundingBox();
  expect(phoneChoice).not.toBeNull();
  expect(phoneMultiplier).not.toBeNull();
  expect(phoneMultiplier!.y).toBeGreaterThanOrEqual(phoneChoice!.y + phoneChoice!.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.setViewportSize({ width: 800, height: 800 });
  const wideChoice = await choice.boundingBox();
  const wideMultiplier = await multiplier.boundingBox();
  expect(wideChoice).not.toBeNull();
  expect(wideMultiplier).not.toBeNull();
  expect(wideMultiplier!.x).toBeGreaterThan(wideChoice!.x + wideChoice!.width);
  expect(wideMultiplier!.y).toBeLessThan(wideChoice!.y + wideChoice!.height);
  expect(wideChoice!.y).toBeLessThan(wideMultiplier!.y + wideMultiplier!.height);
});
