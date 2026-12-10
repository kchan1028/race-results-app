// @covers src/app/admin/events/new/**
import { expect, test } from '@playwright/test';

test('a promoter saves CSV fields, adds a field by hand, and proceeds to rider import @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let firstRequest: unknown;
  await page.route('**/rpc/create_organized_event', (route) => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({ target_organization: 'club', event_name: 'Club race', waves: [
      { name: 'Early', start: '09:00', categories: ['Junior', 'Masters'] },
      { name: 'Late', start: '13:00', categories: ['Open'] },
    ] });
    if (!firstRequest) {
      firstRequest = data;
      return route.abort('connectionreset');
    }
    expect(data).toEqual(firstRequest);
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
  await page.getByRole('button', { name: 'Retry event creation' }).click();
  await expect(page.getByRole('link', { name: 'Import riders' })).toHaveAttribute('href', /^\/admin\/import\?event=[\da-f-]+$/);
  await expect(page.getByRole('link', { name: 'Manage visibility' })).toHaveAttribute('href', /^\/admin\/events\/visibility\?event=[\da-f-]+$/);
});
