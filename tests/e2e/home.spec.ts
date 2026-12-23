// @covers src/app/**
import { expect, test } from '@playwright/test';

test('the homepage offers event search on a narrow screen @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle('Race Results App');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Race Results App' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Race Results App' })).toBeVisible();
  await expect(page.getByRole('search', { name: 'Find events' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the app home page fits a desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Race Results App' })).toBeVisible();
  await expect(page.getByRole('search', { name: 'Find events' })).toBeVisible();
  await page.getByLabel('Search events').fill('Redwood');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/\/\?q=Redwood/);
  await expect(page.getByLabel('Search events')).toHaveValue('Redwood');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
});

test('the shared event directory keeps its own search URLs and rejects invalid event links', async ({ page, request }) => {
  await page.goto('/events?q=Redwood');
  await expect(page.getByLabel('Search events')).toHaveValue('Redwood');
  await page.getByLabel('Search events').fill('Road');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/\/events\?q=Road/);
  expect((await request.get('/e/invalid-event')).status()).toBe(404);
  expect((await request.get('/e/00000000-0000-4000-8000-000000000001/invalid-wave')).status()).toBe(404);
  expect((await request.get('/e/invalid-event/invalid-wave/results.csv')).status()).toBe(404);
  expect((await request.get('/e/00000000-0000-4000-8000-000000000001/invalid-wave/results.csv')).status()).toBe(404);
});
