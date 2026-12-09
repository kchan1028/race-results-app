// @covers src/app/admin/events/new/**
// @covers src/app/admin/import/save-import.tsx
import { expect, test } from '@playwright/test';

test('a promoter saves CSV fields, adds a field by hand, and proceeds to rider import @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  await page.route('**/rpc/create_organized_event', (route) => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({ target_organization: 'club', event_name: 'Club race', waves: [
      { name: 'Early', start: '09:00', categories: ['Junior', 'Masters'] },
      { name: 'Late', start: '13:00', categories: ['Open'] },
    ] });
    return route.fulfill({ json: data.new_event_id });
  });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Club race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByLabel('Load fields from CSV').setInputFiles({
    name: 'fields.csv', mimeType: 'text/csv', buffer: Buffer.from('Wave,Start,Laps,Distance metres,Categories\nEarly,09:00,12,,Junior|Masters'),
  });
  await expect(page.getByLabel('Wave name')).toHaveValue('Early');
  await page.getByRole('button', { name: 'Add a field' }).click();
  const field = page.getByRole('group', { name: 'Field 2' });
  for (const [label, value] of [['Wave name', 'Late'], ['Start time', '13:00'], ['Laps', '14'], ['Categories', 'Open']]) {
    await field.getByLabel(label, { exact: true }).fill(value);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Import riders' })).toHaveAttribute('href', /^\/admin\/import\?event=[\da-f-]+$/);
});

async function signInPromoter(page: import('@playwright/test').Page, organizations: unknown[] = [{ id: 'club', name: 'Fixture club' }]) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: organizations }));
}

async function fillEvent(page: import('@playwright/test').Page) {
  await page.getByLabel('Event name').fill('Club race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByLabel('Wave name').fill('Early');
  await page.getByLabel('Start time').fill('09:00');
  await page.getByLabel('Laps').fill('12');
  await page.getByLabel('Categories').fill('Junior');
}

test('a signed-out visitor is sent to sign in and makes no requests', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/rpc/')) calls.push(request.url()); });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('link', { name: 'Sign in to create an event' })).toHaveAttribute('href', '/sign-in');
  expect(calls).toEqual([]);
});

test('a promoter with no organization sees why and no form', async ({ page }) => {
  await signInPromoter(page, []);
  await page.goto('/admin/events/new');
  await expect(page.getByText('You aren’t assigned to create events for an organization.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create event' })).toHaveCount(0);
});

test('a CSV with the wrong headings is refused and keeps the fields already entered', async ({ page }) => {
  await signInPromoter(page);
  await page.goto('/admin/events/new');
  await page.getByLabel('Wave name').fill('Kept');
  await page.getByLabel('Load fields from CSV').setInputFiles({
    name: 'fields.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Start\nEarly,09:00'),
  });
  await expect(page.getByText('Use the listed CSV headings and include at least one field.')).toBeVisible();
  await expect(page.getByLabel('Wave name')).toHaveValue('Kept');
});

test('a rejected event shows the server reason and lets the promoter fix and resend', async ({ page }) => {
  await signInPromoter(page);
  const ids: string[] = [];
  await page.route('**/rpc/create_organized_event', (route) => {
    ids.push(route.request().postDataJSON().new_event_id);
    return ids.length === 1
      ? route.fulfill({ status: 400, json: { code: '22023', message: 'Category "Junior" is in two fields' } })
      : route.fulfill({ json: ids[1] });
  });
  await page.goto('/admin/events/new');
  await fillEvent(page);
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByText('Category "Junior" is in two fields')).toBeVisible();
  await expect(page.getByLabel('Categories')).toBeEditable();
  await page.getByLabel('Categories').fill('Open');
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Import riders' })).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
});

test('an unconfirmed save retries with the same event id and locks the form meanwhile @smoke', async ({ page }) => {
  await signInPromoter(page);
  const bodies: Array<Record<string, unknown>> = [];
  await page.route('**/rpc/create_organized_event', (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    return bodies.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: body.new_event_id });
  });
  await page.goto('/admin/events/new');
  await fillEvent(page);
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByText('Couldn’t confirm the save. Retry to check the same event.')).toBeVisible();
  await expect(page.getByLabel('Event name')).toBeDisabled();
  await page.getByRole('button', { name: 'Retry event creation' }).click();
  const link = page.getByRole('link', { name: 'Import riders' });
  await expect(link).toHaveAttribute('href', `/admin/import?event=${bodies[0].new_event_id}`);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toEqual(bodies[0]);
});

test('the rider import screen preselects the event it was opened for', async ({ page }) => {
  await signInPromoter(page);
  const target = '00000000-0000-4000-8000-000000000301';
  await page.route('**/rest/v1/rpc/list_my_import_events', (route) => route.fulfill({ json: [
    { event_id: '00000000-0000-4000-8000-000000000300', event_name: 'Other race', event_date: '2030-04-06' },
    { event_id: target, event_name: 'Club race', event_date: '2030-04-07' },
  ] }));
  await page.goto(`/admin/import?event=${target}`);
  await page.getByLabel('Registration CSV').setInputFiles({
    name: 'riders.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Category,Bib\nAna Rider,Junior,101\n'),
  });
  await expect(page.getByLabel('Event', { exact: true })).toHaveValue(target);
});
