// @covers src/app/**
import { expect, test } from '@playwright/test';

test('the app home page loads on a narrow screen @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Race Results App' })).toBeVisible();
  await expect(page.getByText('The timing console is in development')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
