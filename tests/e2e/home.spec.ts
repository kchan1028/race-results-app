// @covers src/app/**
import { expect, test } from '@playwright/test';

test('the app home page loads on a narrow screen @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle('Race Results App');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Race Results App' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Race Results App' })).toBeVisible();
  await expect(page.getByText('The timing console is in development')).toBeVisible();
  await expect(
    page.getByText('The timing console is in development for the Berkeley Omnium trial.'),
  ).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the app home page fits a desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Race Results App' })).toBeVisible();
  await expect(
    page.getByText('The timing console is in development for the Berkeley Omnium trial.'),
  ).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
});
