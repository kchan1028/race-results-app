// @covers src/app/review/**
// @covers src/app/sign-in/sign-in-form.tsx
// @covers src/app/staff-tools.tsx
// @covers src/app/app-bar.tsx
// @covers supabase/migrations/20261205124000_list_official_review_waves.sql
import { expect, test, type Page } from '@playwright/test';
import { openReviewFolds } from './wave-review-folds';

test('an official sees review tools and can open an assigned wave @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signInAs(page, 'fixture-official');
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['review'] }));
  const raceId = 'fixture-review-wave';
  let available = false;
  await page.route('**/rest/v1/rpc/list_my_review_waves', (route) => {
    return !available ? route.fulfill({ status: 400, json: { message: 'Could not list waves' } }) : route.fulfill({
      json: [{
        race_id: raceId,
        wave_name: 'Junior criterium',
        event_name: 'Fixture Omnium Spring Weekend',
        event_date: '2030-04-07',
      }],
    });
  });
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => {
    expect(route.request().postDataJSON()).toEqual({ wave_id: raceId });
    return route.fulfill({
      json: [{ discipline: 'criterium', gun_time_ms: null, lap_confirmation: 'missing', device_evidence: [],
        wave_bibs: [], crossings: [] }],
    });
  });

  await page.goto('/sign-in');
  const tools = page.getByRole('navigation', { name: 'Staff tools' });
  await expect(tools.getByRole('link')).toHaveText(['Review a wave', 'Approve a replacement phone']);
  await expect(page.getByRole('navigation', { name: 'Tools', exact: true }).getByRole('link')).toHaveText(['Review']);
  await expect(tools.getByRole('link', { name: 'Approve a replacement phone' })).toHaveAttribute('href', '/review/handoff');
  await tools.getByRole('link', { name: 'Review a wave' }).click();
  await expect(page.getByText('Couldn’t load your review waves.')).toBeVisible();
  available = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: 'Approve a replacement phone' })).toHaveAttribute('href', '/review/handoff');
  const wave = page.getByRole('link', { name: /Junior criterium.*Fixture Omnium Spring Weekend.*2030-04-07/ });
  await expect(wave).toHaveAttribute('href', `/time/${raceId}/review`);
  expect((await wave.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await wave.click();
  await expect(page.getByRole('heading', { name: 'Wave review' })).toBeVisible();
  await openReviewFolds(page);
  await expect(page.getByText('No accepted crossings yet.')).toBeVisible();
});

test('the official wave index requires staff sign-in before loading any assignments', async ({ page }) => {
  let requests = 0;
  await page.route('**/rest/v1/rpc/list_my_review_waves', (route) => {
    requests += 1;
    return route.fulfill({ json: [] });
  });
  await page.goto('/review');
  await expect(page.getByRole('link', { name: 'Sign in to review a wave' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('link', { name: 'Approve a replacement phone' })).toHaveCount(0);
  expect(requests).toBe(0);
});

for (const [tool, tab, labels] of [
  ['start', 'Start', ['Start a wave']],
  ['time', 'Time', ['Time a wave', 'Show this phone’s id']],
] as const) {
  test(`a volunteer assigned to ${tab} only sees their own tools`, async ({ page }) => {
    await signInAs(page, 'fixture-volunteer');
    let available = false;
    await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => available
      ? route.fulfill({ json: [tool] })
      : route.fulfill({ status: 503, json: { message: 'Unavailable' } }));
    await page.goto('/sign-in');
    const accountTools = page.getByRole('navigation', { name: 'Staff tools' });
    const tabs = page.getByRole('navigation', { name: 'Tools', exact: true });
    await expect(accountTools).toHaveCount(0);
    await expect(tabs.getByRole('link')).toHaveCount(0);
    const retry = page.getByRole('button', { name: 'Retry loading tools' });
    await expect(retry).toBeVisible();
    available = true;
    await retry.click();
    await expect(accountTools.getByRole('link')).toHaveText([...labels]);
    await expect(tabs.getByRole('link')).toHaveText([tab]);

    // The tab can reopen a timing screen when the staff tool request cannot reach the server.
    available = false;
    await page.reload();
    await expect(accountTools.getByRole('link')).toHaveText([...labels]);
    await expect(tabs.getByRole('link')).toHaveText([tab]);
  });
}

async function signInWithTools(page: Page, tools: string[]) {
  await signInAs(page, 'fixture-staff');
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: tools }));
  await page.goto('/sign-in');
}

test('an organizer sees event and rider import tools, and no race-day tools', async ({ page }) => {
  await signInWithTools(page, ['events', 'import']);
  const accountTools = page.getByRole('navigation', { name: 'Staff tools' });
  await expect(accountTools.getByRole('link')).toHaveText(['Create an event', 'Import riders']);
  await expect(accountTools.getByRole('link', { name: 'Import riders' })).toHaveAttribute('href', '/admin/import');
  await expect(accountTools.getByRole('link', { name: 'Create an event' })).toHaveAttribute('href', '/admin/events/new');
  await expect(page.getByRole('navigation', { name: 'Tools', exact: true }).getByRole('link')).toHaveText(['Events', 'Import']);
});

test('signed-in staff with no assignments are told to ask the organizer and see no tool tabs', async ({ page }) => {
  await signInWithTools(page, []);
  await expect(page.getByText('You have no staff assignments. Ask the event organizer to assign you a role.')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Staff tools' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Tools', exact: true }).getByRole('link')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

async function signInAs(page: Page, userId: string) {
  await page.addInitScript((id) => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id, aud: 'authenticated', email: 'volunteer@example.test' },
  })), userId);
}

test('a refused staff tool request does not reopen tools saved earlier @smoke', async ({ page }) => {
  await signInAs(page, 'fixture-volunteer');
  let status = 200;
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => status === 200
    ? route.fulfill({ json: ['time'] })
    : route.fulfill({ status, json: { message: 'Not allowed' } }));
  await page.goto('/sign-in');
  const tabs = page.getByRole('navigation', { name: 'Tools', exact: true });
  await expect(tabs.getByRole('link')).toHaveText(['Time']);

  // The server answered and refused, so a revoked assignment must not come back from the saved copy.
  status = 403;
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Staff tools' })).toHaveCount(0);
  await expect(tabs.getByRole('link')).toHaveCount(0);

  // Losing connection later must not bring back the refused tool.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  await expect(tabs.getByRole('link')).toHaveCount(0);
});

test('tools saved for another account are not shown when the server cannot be reached', async ({ page }) => {
  await signInAs(page, 'fixture-volunteer');
  await page.addInitScript(() => sessionStorage.setItem('race-results-staff-tools',
    JSON.stringify({ userId: 'fixture-other-official', tools: ['review'] })));
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
  let requests = 0;
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => {
    requests += 1;
    return route.fulfill({ json: ['time'] });
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Staff tools' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Tools', exact: true }).getByRole('link')).toHaveCount(0);
  expect(requests).toBe(0);
});

test('an offline phone reopens saved tools without asking the server, and refreshes them when back online', async ({ page, context }) => {
  await signInAs(page, 'fixture-volunteer');
  let tools = ['start'];
  let requests = 0;
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => {
    requests += 1;
    return route.fulfill({ json: tools });
  });
  await page.goto('/sign-in');
  const tabs = page.getByRole('navigation', { name: 'Tools', exact: true });
  await expect(tabs.getByRole('link')).toHaveText(['Start']);

  // Coming back online asks the server again and shows the current assignment.
  tools = ['time'];
  await context.setOffline(true);
  await context.setOffline(false);
  await expect(tabs.getByRole('link')).toHaveText(['Time']);

  // A reload that starts offline uses the saved copy and sends no request.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
  const before = requests;
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Staff tools' }).getByRole('link'))
    .toHaveText(['Time a wave', 'Show this phone’s id']);
  await expect(tabs.getByRole('link')).toHaveText(['Time']);
  expect(requests).toBe(before);
});

test('a server outage after a refusal does not bring back the tools saved before it', async ({ page }) => {
  await signInAs(page, 'fixture-volunteer');
  let status = 200;
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => status === 200
    ? route.fulfill({ json: ['start'] })
    : route.fulfill({ status, json: { message: 'Refused or unavailable' } }));
  await page.goto('/sign-in');
  const tabs = page.getByRole('navigation', { name: 'Tools', exact: true });
  await expect(tabs.getByRole('link')).toHaveText(['Start']);
  expect(await page.evaluate(() => sessionStorage.getItem('race-results-staff-tools'))).toContain('start');

  status = 401;
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('race-results-staff-tools'))).toBeNull();

  // A 5xx falls back to the saved copy, which the refusal must already have discarded.
  status = 503;
  const retry = page.waitForResponse((response) =>
    response.url().endsWith('/rpc/list_my_staff_tools') && response.status() === 503);
  await page.getByRole('button', { name: 'Retry loading tools' }).click();
  await retry;
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Staff tools' })).toHaveCount(0);
  await expect(tabs.getByRole('link')).toHaveCount(0);
});

test('tools saved for another account are not shown when the server is down', async ({ page }) => {
  await signInAs(page, 'fixture-volunteer');
  await page.addInitScript(() => sessionStorage.setItem('race-results-staff-tools',
    JSON.stringify({ userId: 'fixture-other-official', tools: ['review'] })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) =>
    route.fulfill({ status: 503, json: { message: 'Unavailable' } }));
  await page.goto('/sign-in');
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Staff tools' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Tools', exact: true }).getByRole('link')).toHaveCount(0);
});
