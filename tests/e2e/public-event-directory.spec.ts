// @covers src/app/(public)/**
// @covers src/app/page.tsx
// @covers src/server/public-results.ts
import { expect, test } from '@playwright/test';

// The browser test server has no freeze database, so event reads fail and the
// directory shows its load-failure state. These tests cover the parts that do
// not need published data: filter handling, search URLs and the error paths.

test('the events page searches by name, year and discipline @smoke', async ({ page }) => {
  const response = await page.goto('/events');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle('Find an event · Race Results App');
  await expect(page.getByRole('heading', { level: 1, name: 'Find an event' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();

  await page.getByLabel('Search events').fill('Omnium');
  await page.getByLabel('Year').fill('2026');
  await page.getByLabel('Discipline').selectOption('criterium');
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  await expect(page).toHaveURL(/\/events\?q=Omnium&year=2026&discipline=criterium$/);
  await expect(page.getByLabel('Search events')).toHaveValue('Omnium');
  await expect(page.getByLabel('Year')).toHaveValue('2026');
  await expect(page.getByLabel('Discipline')).toHaveValue('criterium');
});

test('the directory drops invalid filters and trims a long search', async ({ page }) => {
  const long = 'a'.repeat(150);
  await page.goto(`/events?q=${encodeURIComponent(`  ${long}  `)}&year=99&discipline=track&page=0`);
  await expect(page.getByLabel('Search events')).toHaveValue('a'.repeat(100));
  await expect(page.getByLabel('Year')).toHaveValue('');
  await expect(page.getByLabel('Discipline')).toHaveValue('');

  await page.goto('/?year=0999&discipline=road');
  await expect(page.getByLabel('Year')).toHaveValue('');
  await expect(page.getByLabel('Discipline')).toHaveValue('road');
});

test('the directory says when events cannot be loaded', async ({ page }) => {
  for (const path of ['/', '/events']) {
    await page.goto(path);
    await expect(page.getByText('Couldn’t load events. Try searching again in a moment.')).toBeVisible();
    await expect(page.getByRole('list').filter({ has: page.locator('.directory-event') })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Event pages' })).toHaveCount(0);
  }
});

test('event links reject malformed IDs and show the public error page when the event cannot load', async ({ page, request }) => {
  for (const id of ['not-a-uuid', '00000000-0000-0000-0000-00000000000', "1' or '1'='1"]) {
    expect((await request.get(`/e/${encodeURIComponent(id)}`)).status()).toBe(404);
  }

  await page.goto('/e/00000000-0000-4000-8000-000000000000');
  await expect(page.getByRole('heading', { name: 'Couldn’t load events and results' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('series links reject malformed IDs and show the public error page when standings cannot load', async ({ page, request }) => {
  expect((await request.get('/series/not-a-uuid/standings')).status()).toBe(404);

  await page.goto('/series/00000000-0000-4000-8000-000000000000/standings');
  await expect(page.getByRole('heading', { name: 'Couldn’t load events and results' })).toBeVisible();
});
