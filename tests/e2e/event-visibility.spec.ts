// @covers src/app/admin/events/visibility/**
// @covers supabase/migrations/20261210190000_event_publication.sql
// @covers src/app/admin/events/new/**
import { expect, test } from '@playwright/test';

test('an event admin publishes a public draft, releases a frozen result, then makes the event private', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-token', refresh_token: 'fixture-refresh',
    expires_at: Math.floor(Date.now() / 1000) + 3_600,
    user: { id: 'fixture-admin', email: 'admin@example.test' },
  })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['events'] }));
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ json: [{
    event_id: 'fixture-event', event_name: 'Fixture Road Race', event_date: '2030-04-07',
    public_visibility: true, published: false,
    waves: [{ id: 'fixture-wave', name: 'Open wave', latest_snapshot_seq: 2, published_snapshot_seq: null }],
  }] }));
  const eventWrites: unknown[] = [];
  const waveWrites: unknown[] = [];
  await page.route('**/rest/v1/rpc/set_event_publication', (route) => {
    eventWrites.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.route('**/rest/v1/rpc/set_wave_publication', (route) => {
    waveWrites.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });

  await page.goto('/admin/events/visibility');
  await expect(page.getByRole('radio', { name: 'Public', exact: true })).toBeChecked();
  await expect(page.getByText('Public event page is hidden.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View public page' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Publish event page' }).check();
  await page.getByRole('button', { name: 'Save visibility' }).click();
  await expect(page.getByText('Public event page is visible.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View public page' })).toHaveAttribute('href', '/e/fixture-event');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: 'Release snapshot 2' }).click();
  const releaseDialog = page.getByRole('dialog', { name: 'Release this result?' });
  await expect(releaseDialog).toContainText('snapshot 2');
  await expect(releaseDialog).toContainText('Withdraw results');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 1280, height: 720 });
  await releaseDialog.getByRole('button', { name: 'Go back' }).click();
  await expect(releaseDialog).toHaveCount(0);
  expect(waveWrites).toEqual([]);
  await page.getByRole('button', { name: 'Release snapshot 2' }).click();
  await page.getByRole('dialog', { name: 'Release this result?' }).getByRole('button', { name: 'Release this result', exact: true }).click();
  await expect(page.getByText('Released snapshot 2')).toBeVisible();
  await page.getByRole('radio', { name: 'Private', exact: true }).check();
  await page.getByRole('button', { name: 'Save visibility' }).click();
  await expect(page.getByText('Public event page is hidden.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View public page' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Withdraw results' }).click();
  await expect(page.getByText('Results have not been released.')).toBeVisible();

  expect(eventWrites).toEqual([
    { target_event: 'fixture-event', show_publicly: true, publish_page: true },
    { target_event: 'fixture-event', show_publicly: false, publish_page: true },
  ]);
  expect(waveWrites).toEqual([
    { target_wave: 'fixture-wave', release_snapshot: 2 },
    { target_wave: 'fixture-wave', release_snapshot: null },
  ]);
});

const signIn = async (page: import('@playwright/test').Page) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-token', refresh_token: 'fixture-refresh',
    expires_at: Math.floor(Date.now() / 1000) + 3_600,
    user: { id: 'fixture-admin', email: 'admin@example.test' },
  })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['events'] }));
};

const twoEvents = [
  { event_id: 'event-a', event_name: 'Fixture Crit', event_date: '2030-04-07', public_visibility: true, published: true,
    waves: [{ id: 'wave-a', name: 'Masters', latest_snapshot_seq: 3, published_snapshot_seq: 3 }] },
  { event_id: 'event-b', event_name: 'Fixture Hill Climb', event_date: '2030-05-12', public_visibility: false, published: false,
    waves: [
      { id: 'wave-b1', name: 'Juniors', latest_snapshot_seq: 4, published_snapshot_seq: 2 },
      { id: 'wave-b2', name: 'Open', latest_snapshot_seq: null, published_snapshot_seq: null },
    ] },
];

test('signed-out visitors are sent to sign in @smoke', async ({ page }) => {
  await page.goto('/admin/events/visibility');
  await expect(page.getByRole('heading', { name: 'Event visibility' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set up a series' })).toHaveAttribute('href', '/admin/events/series');
  await expect(page.getByRole('link', { name: 'Sign in to manage event visibility' })).toHaveAttribute('href', '/sign-in');
});

test('the event query parameter picks the event, and switching events shows that event\'s settings @smoke', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ json: twoEvents }));

  await page.goto('/admin/events/visibility?event=event-b');
  const picker = page.getByLabel('Event', { exact: true });
  await expect(picker).toHaveValue('event-b');
  await expect(page.getByRole('radio', { name: 'Private', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Publish event page' })).not.toBeChecked();
  await expect(page.getByText('Public event page is hidden.')).toBeVisible();
  // A newer freeze than the released one offers a release; a wave with no freeze offers nothing.
  await expect(page.getByRole('button', { name: 'Release snapshot 4' })).toBeVisible();
  await expect(page.getByText('Released snapshot 2')).toBeVisible();
  await expect(page.getByText('No frozen results yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Withdraw results' })).toHaveCount(1);

  await picker.selectOption('event-a');
  await expect(page.getByRole('radio', { name: 'Public', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Publish event page' })).toBeChecked();
  await expect(page.getByText('Public event page is visible.')).toBeVisible();
  await expect(page.getByText('Released snapshot 3')).toBeVisible();
  // The latest freeze is already released, so there is nothing new to release.
  await expect(page.getByRole('button', { name: /Release snapshot/ })).toHaveCount(0);
});

test('an unknown event query parameter falls back to the first event', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ json: twoEvents }));
  await page.goto('/admin/events/visibility?event=missing');
  await expect(page.getByLabel('Event', { exact: true })).toHaveValue('event-a');
});

test('failed saves report an error and keep the stored settings', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ json: [twoEvents[1]] }));
  await page.route('**/rest/v1/rpc/set_event_publication', (route) => route.fulfill({ status: 403, json: { message: 'denied' } }));
  await page.route('**/rest/v1/rpc/set_wave_publication', (route) => route.fulfill({ status: 403, json: { message: 'denied' } }));

  await page.goto('/admin/events/visibility');
  await page.getByRole('radio', { name: 'Public', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Publish event page' }).check();
  await page.getByRole('button', { name: 'Save visibility' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Couldn’t save visibility. Check your connection and try again.' })).toBeVisible();
  await expect(page.getByText('Public event page is hidden.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save visibility' })).toBeEnabled();

  await page.getByRole('button', { name: 'Release snapshot 4' }).click();
  await page.getByRole('dialog', { name: 'Release this result?' }).getByRole('button', { name: 'Release this result', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Couldn’t save the results setting. Try again.' })).toBeVisible();
  await expect(page.getByText('Released snapshot 2')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Release snapshot 4' })).toBeEnabled();
});

test('a failed event list load shows an alert', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ status: 500, json: { message: 'boom' } }));
  await page.goto('/admin/events/visibility');
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t load your events. Reload to try again.' })).toBeVisible();
});

test('staff with no events they can manage are told what access they need', async ({ page }) => {
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ json: [] }));
  await page.goto('/admin/events/visibility');
  await expect(page.getByText('You need event owner or club admin access to manage visibility.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save visibility' })).toHaveCount(0);
});

test('signed-in staff reach visibility settings from event creation', async ({ page }) => {
  await signIn(page);
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  await page.goto('/admin/events/new');
  await expect(page.getByRole('link', { name: 'Manage event visibility' })).toHaveAttribute('href', '/admin/events/visibility');
});

test('signed-out visitors do not see the visibility link on event creation', async ({ page }) => {
  await page.goto('/admin/events/new');
  await expect(page.getByRole('link', { name: 'Sign in to create an event' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage event visibility' })).toHaveCount(0);
});
