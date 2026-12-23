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
    expect(JSON.stringify(data.waves)).not.toMatch(/bib/i);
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
  await page.getByRole('button', { name: 'Next', exact: true }).click();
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
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Number the categories' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('This criterium is Club race on April 7, 2030 at Fixture park, Pacific time.')).toBeVisible();
  await expect(page.getByText('Early starts at 09:00 for 12 laps with Junior and Masters.')).toBeVisible();
  await expect(page.getByText('Late starts at 13:00 for 14 laps with Open.')).toBeVisible();
  await expect(page.getByText('Bib ranges: Junior 1 to 100, Masters 101 to 200, and Open 201 to 300.')).toBeVisible();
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
  await page.getByLabel('Event name').fill('Club race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('Laps')).toBeVisible();
  await expect(page.getByLabel('Distance in metres')).toHaveCount(0);
  await page.getByLabel('Laps').fill('8');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByLabel('Discipline').selectOption('road');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('Distance in metres')).toBeVisible();
  await expect(page.getByLabel('Laps')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByLabel('Discipline').selectOption('criterium');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('Laps')).toHaveValue('8');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('this browser keeps the race day draft across a reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Draft race');
  await page.waitForFunction(() => sessionStorage.getItem('race-results-event-draft')?.includes('Draft race'));
  await page.reload();
  await expect(page.getByLabel('Event name')).toHaveValue('Draft race');
});

test('a failed save retries the same event after a reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let firstRequest: unknown;
  await page.route('**/rpc/create_organized_event', (route) => {
    const data = route.request().postDataJSON();
    if (!firstRequest) {
      firstRequest = data;
      return route.abort('connectionreset');
    }
    expect(data).toEqual(firstRequest);
    return route.fulfill({ json: data.new_event_id });
  });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Retry race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const [label, value] of [['Wave name', 'Early'], ['Start time', '09:00'], ['Laps', '12'], ['Category', 'Open']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  await page.waitForFunction(() => sessionStorage.getItem('race-results-event-draft')?.includes('new_event_id'));
  const stored = await page.evaluate(() => sessionStorage.getItem('race-results-event-draft') ?? '');
  expect(stored).not.toContain('fixture-access-token');
  await page.reload();
  await page.getByRole('button', { name: 'Retry event creation' }).click();
  await expect(page.getByRole('status').getByText('Event created.')).toBeVisible();
});

test('a failed club list after a reload still asks you to retry', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  let failClubs = false;
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => {
    if (failClubs) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'club list failed', code: 'PGRST000' }) });
    return route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] });
  });
  await page.route('**/rpc/create_organized_event', (route) => route.abort('connectionreset'));
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Retry race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const [label, value] of [['Wave name', 'Early'], ['Start time', '09:00'], ['Laps', '12'], ['Category', 'Open']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  failClubs = true;
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Couldn’t confirm the save. Retry to check the same event.');
  await expect(page.getByRole('status')).toContainText('Couldn’t load your organizations. Reload the page to try again.');
  const stored = await page.evaluate(() => sessionStorage.getItem('race-results-event-draft') ?? '');
  expect(stored).toContain('new_event_id');
  expect(stored).not.toContain('fixture-access-token');
});

test('a failed draft save after a reload still asks you to retry', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
    }));
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'race-results-event-draft' && this.getItem('race-results-fail-draft') === '1') {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  });
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  await page.route('**/rpc/create_organized_event', (route) => route.abort('connectionreset'));
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Retry race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const [label, value] of [['Wave name', 'Early'], ['Start time', '09:00'], ['Laps', '12'], ['Category', 'Open']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('race-results-fail-draft', '1'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Couldn’t confirm the save. Retry to check the same event.');
  await expect(page.getByRole('status')).toContainText('This browser could not keep the draft. Stay on this page until you create the event.');
  const stored = await page.evaluate(() => sessionStorage.getItem('race-results-event-draft') ?? '');
  expect(stored).toContain('new_event_id');
  expect(stored).not.toContain('fixture-access-token');
});

test('a failed club list and a failed draft save still ask you to retry', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
    }));
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'race-results-event-draft' && this.getItem('race-results-fail-draft') === '1') {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  });
  let failClubs = false;
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => {
    if (failClubs) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'club list failed', code: 'PGRST000' }) });
    return route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] });
  });
  await page.route('**/rpc/create_organized_event', (route) => route.abort('connectionreset'));
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Retry race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const [label, value] of [['Wave name', 'Early'], ['Start time', '09:00'], ['Laps', '12'], ['Category', 'Open']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  failClubs = true;
  await page.evaluate(() => sessionStorage.setItem('race-results-fail-draft', '1'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry event creation' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Couldn’t confirm the save. Retry to check the same event.');
  await expect(page.getByRole('status')).toContainText('Couldn’t load your organizations. Reload the page to try again.');
  await expect(page.getByRole('status')).toContainText('This browser could not keep the draft. Stay on this page until you create the event.');
  const stored = await page.evaluate(() => sessionStorage.getItem('race-results-event-draft') ?? '');
  expect(stored).toContain('new_event_id');
  expect(stored).not.toContain('fixture-access-token');
});

test('filling one blank name shows the next blank name', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  await page.goto('/admin/events/new');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Event name is required. Spaces alone do not count.');
  await page.getByLabel('Event name').fill('Two blanks');
  await expect(page.getByRole('status')).toHaveText('Venue is required. Spaces alone do not count.');
  await expect(page.getByLabel('Event name')).toHaveAttribute('aria-invalid', 'false');
  await page.getByLabel('Venue').fill('Fixture park');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a name that is only spaces stays on that step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('   ');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Event name is required. Spaces alone do not count.');
  await expect(page.getByLabel('Event name')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Event name').fill('Space race');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Wave name').fill('Early');
  await page.getByLabel('Start time').fill('09:00');
  await page.getByLabel('Laps').fill('12');
  await page.getByLabel('Category').fill('   ');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Category name is required. Spaces alone do not count.');
  await expect(page.getByLabel('Category')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Category')).toHaveJSProperty('validationMessage', 'Category name is required. Spaces alone do not count.');
  await page.getByLabel('Category').fill('Open');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
});

test('the same category name stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Repeat race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const [label, value] of [['Wave name', 'Early'], ['Start time', '09:00'], ['Laps', '12'], ['Category', 'Open']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Add a start wave' }).click();
  const second = page.getByRole('group', { name: 'Start wave 2' });
  for (const [label, value] of [['Wave name', 'Late'], ['Start time', '10:00'], ['Laps', '8'], ['Category', ' open']]) {
    await second.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Open is used more than once. Each category needs its own name.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  const firstCategory = page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Category', { exact: true });
  const secondCategory = second.getByLabel('Category', { exact: true });
  await expect(firstCategory).toHaveAttribute('aria-invalid', 'true');
  await expect(secondCategory).toHaveAttribute('aria-invalid', 'true');
  await expect(firstCategory).toBeFocused();
  expect(created).toBe(false);
  await secondCategory.fill('Women');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(secondCategory).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a repeated category on review returns to the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Repeat race',
    date: '2030-04-07',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '09:00', laps: '12', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
      { name: 'Late', start: '10:00', laps: '8', distance: '', categories: [{ name: 'open', bibStart: '101', bibEnd: '200' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Open is used more than once. Each category needs its own name.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Category', { exact: true })).toBeFocused();
  expect(created).toBe(false);
});

test('a skipped start time stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Gap race');
  await page.getByLabel('Event date').fill('2026-03-08');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Load waves from a spreadsheet').click();
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'gap.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Wave,Start,Laps,Distance metres,Categories\nEarly,02:30,12,,Open'),
  });
  const start = page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Start time');
  await expect(start).toHaveValue('02:30');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early starts at 02:30. The local clock skips that time. Choose another time.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(start).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  expect(created).toBe(false);
  await start.fill('03:00');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(start).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a skipped start on review returns to the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Gap race',
    date: '2026-03-08',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '02:30', laps: '12', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early starts at 02:30. The local clock skips that time. Choose another time.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Start time')).toBeFocused();
  expect(created).toBe(false);
});

test('a repeated fall-back hour still leaves the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Overlap race');
  await page.getByLabel('Event date').fill('2026-11-01');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const [label, value] of [['Wave name', 'Early'], ['Start time', '01:30'], ['Laps', '12'], ['Category', 'Open']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
});

test('a spreadsheet start of 9:00 shows as 09:00', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Clock race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Load waves from a spreadsheet').click();
  const columns = 'Wave,Start,Laps,Distance metres,Categories\n';
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'fields.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`${columns}Early,9:00,12,,Open\nLate,9:00:00,8,,Women`),
  });
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Start time')).toHaveValue('09:00');
  await expect(page.getByRole('group', { name: 'Start wave 2' }).getByLabel('Start time')).toHaveValue('09:00');
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'bad.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`${columns}Bad,9:00 AM,12,,Open`),
  });
  await expect(page.getByRole('status')).toHaveText('Row 2 needs a start time like 09:00.');
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Wave name')).toHaveValue('Early');
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Start time')).toHaveValue('09:00');
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a spreadsheet laps value of 12.0 shows as 12', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Whole race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Load waves from a spreadsheet').click();
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'whole.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Wave,Start,Laps,Distance metres,Categories\nEarly,09:00,12.0,,Open'),
  });
  const laps = page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Laps');
  await expect(laps).toHaveValue('12');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a laps value that is not a whole number stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Fraction race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Load waves from a spreadsheet').click();
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'fraction.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Wave,Start,Laps,Distance metres,Categories\nEarly,09:00,12.5,,Open'),
  });
  const laps = page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Laps');
  await expect(laps).toHaveValue('12.5');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a whole number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(laps).toHaveAttribute('aria-invalid', 'true');
  await expect(laps).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  expect(created).toBe(false);
  await laps.fill('12');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(laps).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a fractional laps value on review returns to the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Fraction race',
    date: '2030-04-07',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '09:00', laps: '12.5', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a whole number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Laps')).toBeFocused();
  expect(created).toBe(false);
});

test('a laps value of 0 stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Zero race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const laps = wave.getByLabel('Laps');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('09:00');
  await laps.fill('0');
  await wave.getByLabel('Category').fill('Open');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a whole number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(laps).toHaveAttribute('aria-invalid', 'true');
  await expect(laps).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Early needs a whole number of laps.');
  expect(created).toBe(false);
  await laps.fill('12');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(laps).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a laps value of 0 on review returns to the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Zero race',
    date: '2030-04-07',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '09:00', laps: '0', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a whole number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Laps')).toBeFocused();
  expect(created).toBe(false);
});

test('a blank laps value stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Blank race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const laps = wave.getByLabel('Laps');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('09:00');
  await wave.getByLabel('Category').fill('Open');
  await expect(laps).toHaveValue('');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(laps).toHaveAttribute('aria-invalid', 'true');
  await expect(laps).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Early needs a number of laps.');
  expect(created).toBe(false);
  await laps.fill('12');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(laps).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a blank start time stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Blank start');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const start = wave.getByLabel('Start time');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Category').fill('Open');
  await wave.getByLabel('Laps').fill('12');
  await expect(start).toHaveValue('');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(start).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  expect(created).toBe(false);
  await start.fill('09:00');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(start).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('an unfinished start time stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished start');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const start = wave.getByLabel('Start time');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Category').fill('Open');
  await wave.getByLabel('Laps').fill('12');
  await start.pressSequentially('090');
  await expect(start).toHaveValue('');
  expect(await start.evaluate((input) => !(input as HTMLInputElement).validity.valid)).toBe(true);
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(start).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  expect(created).toBe(false);
  await start.fill('09:00');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(start).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('an unfinished laps value stays on the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished laps');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const laps = wave.getByLabel('Laps');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('09:00');
  await wave.getByLabel('Category').fill('Open');
  await laps.pressSequentially('12e');
  await expect(laps).toHaveValue('');
  expect(await laps.evaluate((input) => !(input as HTMLInputElement).validity.valid)).toBe(true);
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(laps).toHaveAttribute('aria-invalid', 'true');
  await expect(laps).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Early needs a number of laps.');
  expect(created).toBe(false);
  await laps.fill('12');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(laps).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('an unfinished laps value does not hide a blank category', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished laps');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const laps = wave.getByLabel('Laps');
  const category = wave.getByLabel('Category');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('09:00');
  await laps.pressSequentially('12e');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Category name is required. Spaces alone do not count.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(category).toHaveAttribute('aria-invalid', 'true');
  await expect(category).toBeFocused();
  expect(created).toBe(false);
  await category.fill('Open');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a number of laps.');
  await expect(laps).toHaveAttribute('aria-invalid', 'true');
  await expect(laps).toBeFocused();
  expect(created).toBe(false);
});

test('an unfinished start time stays ahead of an unfinished laps value', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished start');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const start = wave.getByLabel('Start time');
  const laps = wave.getByLabel('Laps');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Category').fill('Open');
  await laps.pressSequentially('12e');
  await start.pressSequentially('090');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(start).toBeFocused();
  expect(created).toBe(false);
});

test('an unfinished start time does not hide a blank category', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished start');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  const start = wave.getByLabel('Start time');
  const category = wave.getByLabel('Category');
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Laps').fill('12');
  await start.pressSequentially('090');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Category name is required. Spaces alone do not count.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(category).toHaveAttribute('aria-invalid', 'true');
  await expect(category).toBeFocused();
  expect(created).toBe(false);
  await category.fill('Open');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(start).toBeFocused();
  expect(created).toBe(false);
});

test('a blank start time on review returns to the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Blank start',
    date: '2030-04-07',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '', laps: '12', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a start time.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Start time')).toBeFocused();
  expect(created).toBe(false);
});

test('a blank laps value on review returns to the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Blank race',
    date: '2030-04-07',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '09:00', laps: '', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early needs a number of laps.');
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Laps')).toBeFocused();
  expect(created).toBe(false);
});

test('a spreadsheet distance of 56,000 shows as 56000', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Road race');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Load waves from a spreadsheet').click();
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'road.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Wave,Start,Laps,Distance metres,Categories\nEarly,09:00,,"56,000",Open\nLate,09:10,,56000.0,Women'),
  });
  await expect(page.getByRole('group', { name: 'Start wave 1' }).getByLabel('Distance in metres')).toHaveValue('56000');
  await expect(page.getByRole('group', { name: 'Start wave 2' }).getByLabel('Distance in metres')).toHaveValue('56000');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a blank event date stays on the race day step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Blank date');
  const date = page.getByLabel('Event date');
  await expect(date).toHaveValue('');
  await page.getByLabel('Venue').fill('Fixture park');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await expect(date).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  expect(created).toBe(false);
  await page.getByLabel('Event name').fill('Blank date day');
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  await date.fill('2030-04-07');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(date).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('an unfinished event date stays on the race day step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished date');
  const date = page.getByLabel('Event date');
  await page.getByLabel('Venue').fill('Fixture park');
  await date.pressSequentially('2');
  expect(await date.evaluate((input) => !(input as HTMLInputElement).validity.valid)).toBe(true);
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await expect(date).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  expect(created).toBe(false);
  await date.fill('2030-04-07');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(date).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('an unfinished event date does not hide a blank venue', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Unfinished date');
  const date = page.getByLabel('Event date');
  const venue = page.getByLabel('Venue');
  await date.pressSequentially('2');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Venue is required. Spaces alone do not count.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(venue).toHaveAttribute('aria-invalid', 'true');
  await expect(venue).toBeFocused();
  expect(created).toBe(false);
  await venue.fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await expect(date).toBeFocused();
  expect(created).toBe(false);
});

test('a blank event date on review returns to the race day step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Blank date',
    date: '',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '09:00', laps: '12', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Choose an event date.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByLabel('Event date')).toBeFocused();
  expect(created).toBe(false);
});

test('a blank club stays on the race day step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({
    json: [{ id: 'north', name: 'North club' }, { id: 'south', name: 'South club' }],
  }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  const club = page.getByLabel('Club');
  await expect(club).toHaveValue('');
  await page.getByLabel('Event name').fill('Blank club');
  await page.getByLabel('Event date').fill('2030-04-07');
  await page.getByLabel('Venue').fill('Fixture park');
  await expect(page.getByRole('status')).toHaveText('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Choose a club.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(club).toHaveAttribute('aria-invalid', 'true');
  await expect(club).toBeFocused();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Choose a club.');
  expect(created).toBe(false);
  await page.getByLabel('Event name').fill('Blank club day');
  await expect(page.getByRole('status')).toHaveText('Choose a club.');
  await club.selectOption('north');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(club).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a blank club on review returns to the race day step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Blank club',
    date: '2030-04-07',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: '',
    waves: [
      { name: 'Early', start: '09:00', laps: '12', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({
    json: [{ id: 'north', name: 'North club' }, { id: 'south', name: 'South club' }],
  }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Choose a club.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByLabel('Club')).toBeFocused();
  expect(created).toBe(false);
});

test('a start before this page can store stays on the race day step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Early race');
  await page.getByLabel('Event date').fill('1969-12-31');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('09:00');
  await wave.getByLabel('Laps').fill('12');
  await wave.getByLabel('Category').fill('Open');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const date = page.getByLabel('Event date');
  await expect(page.getByRole('status')).toHaveText('Early starts before this page can store. Choose a later date or time.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(date).toBeFocused();
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Early starts before this page can store. Choose a later date or time.');
  expect(created).toBe(false);
  await page.getByLabel('Event name').fill('Early race day');
  await expect(page.getByRole('status')).toHaveText('Early starts before this page can store. Choose a later date or time.');
  await date.fill('2030-04-07');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(date).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Start waves' })).toBeVisible();
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the first instant this page can store leaves the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Boundary race');
  await page.getByLabel('Event date').fill('1969-12-31');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('16:00');
  await wave.getByLabel('Laps').fill('12');
  await wave.getByLabel('Category').fill('Open');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  expect(created).toBe(false);
  await page.getByRole('button', { name: 'Back' }).click();
  await wave.getByLabel('Start time').fill('15:59');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early starts before this page can store. Choose a later date or time.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByLabel('Event date')).toBeFocused();
  expect(created).toBe(false);
  await page.getByLabel('Time zone').selectOption('Pacific/Honolulu');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByLabel('Event date')).toHaveAttribute('aria-invalid', 'false');
  expect(created).toBe(false);
});

test('a start on the first day of 1970 leaves the wave step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await page.getByLabel('Event name').fill('Epoch race');
  await page.getByLabel('Event date').fill('1970-01-01');
  await page.getByLabel('Venue').fill('Fixture park');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const wave = page.getByRole('group', { name: 'Start wave 1' });
  await wave.getByLabel('Wave name').fill('Early');
  await wave.getByLabel('Start time').fill('09:00');
  await wave.getByLabel('Laps').fill('12');
  await wave.getByLabel('Category').fill('Open');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('First bib for Open')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('');
  expect(created).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a stored race day before this page can store returns to the first step', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-promoter', aud: 'authenticated' },
  })));
  await page.addInitScript(() => sessionStorage.setItem('race-results-event-draft', JSON.stringify({
    step: 4,
    name: 'Early race',
    date: '1969-12-31',
    venue: 'Fixture park',
    discipline: 'criterium',
    timezone: 'America/Los_Angeles',
    organization: 'club',
    waves: [
      { name: 'Early', start: '09:00', laps: '12', distance: '', categories: [{ name: 'Open', bibStart: '1', bibEnd: '100' }] },
    ],
  })));
  await page.route('**/rpc/list_my_event_setup_organizations', (route) => route.fulfill({ json: [{ id: 'club', name: 'Fixture club' }] }));
  let created = false;
  await page.route('**/rpc/create_organized_event', () => { created = true; });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Early starts before this page can store. Choose a later date or time.');
  await expect(page.getByRole('group', { name: 'Race day' })).toBeVisible();
  await expect(page.getByLabel('Event date')).toBeFocused();
  expect(created).toBe(false);
});
