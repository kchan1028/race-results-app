// @covers src/app/admin/events/new/**
import { expect, test } from '@playwright/test';

test('a promoter saves spreadsheet waves, adds a wave by hand, and proceeds to rider import @smoke', async ({ page }) => {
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
  await page.getByText('Load waves from a spreadsheet').click();
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'fields.csv', mimeType: 'text/csv', buffer: Buffer.from('Wave,Start,Laps,Distance metres,Categories\nEarly,09:00,12,,Junior|Masters'),
  });
  await expect(page.getByLabel('Wave name')).toHaveValue('Early');
  await page.getByRole('button', { name: 'Add a start wave' }).click();
  const field = page.getByRole('group', { name: 'Start wave 2' });
  for (const [label, value] of [['Wave name', 'Late'], ['Start time', '13:00'], ['Laps', '14'], ['Category', 'Open']]) {
    await field.getByLabel(label, { exact: true }).fill(value);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await page.getByRole('button', { name: 'Retry event creation' }).click();
  await expect(page.getByRole('link', { name: 'Import riders' })).toHaveAttribute('href', /^\/admin\/import\?event=[\da-f-]+$/);
  await expect(page.getByRole('link', { name: 'Manage visibility' })).toHaveAttribute('href', /^\/admin\/events\/visibility\?event=[\da-f-]+$/);
});

test('one club skips the club picker, and the discipline decides laps or distance', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  await page.goto('/admin/events/new');
  await expect(page.getByText('Fixture club')).toBeVisible();
  await expect(page.getByLabel('Club')).toHaveCount(0);
  await expect(page.getByLabel('Time zone')).toHaveValue('America/Los_Angeles');
  await expect(page.getByLabel('Laps')).toBeVisible();
  await expect(page.getByLabel('Distance in metres')).toHaveCount(0);
  await page.getByLabel('Laps').fill('8');
  await page.getByLabel('Discipline').selectOption('road');
  await expect(page.getByLabel('Distance in metres')).toBeVisible();
  await expect(page.getByLabel('Laps')).toHaveCount(0);
  await page.getByLabel('Discipline').selectOption('criterium');
  await expect(page.getByLabel('Laps')).toHaveValue('8');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
