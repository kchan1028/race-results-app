// @covers src/app/admin/events/visibility/**
// @covers supabase/migrations/20261210190000_event_publication.sql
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
  await page.getByRole('checkbox', { name: 'Publish event page' }).check();
  await page.getByRole('button', { name: 'Save visibility' }).click();
  await expect(page.getByText('Public event page is visible.')).toBeVisible();

  await page.getByRole('button', { name: 'Release snapshot 2' }).click();
  await expect(page.getByText('Released snapshot 2')).toBeVisible();
  await page.getByRole('radio', { name: 'Private', exact: true }).check();
  await page.getByRole('button', { name: 'Save visibility' }).click();
  await expect(page.getByText('Public event page is hidden.')).toBeVisible();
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
