// @covers src/app/help/**
// @covers src/content/help.ts
import { expect, test } from '@playwright/test';

test('a signed-out visitor can open a word and the page help on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/admin/events/new');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  // Chrome exposes summary as a disclosure triangle. This Playwright build does not map that to a button.
  await page.locator('summary', { hasText: 'Help for this page' }).click();
  await expect(page.getByRole('heading', { name: 'What this page does' })).toBeVisible();
  await page.getByRole('button', { name: 'Category', exact: true }).click();
  await expect(page.getByText('A group of riders who compete against each other')).toBeVisible();
  await page.getByRole('button', { name: 'Learn more about Category' }).click();
  const dialog = page.getByRole('dialog', { name: 'Category' });
  await expect(dialog.getByRole('heading', { name: 'Category' })).toBeVisible();
  await expect(dialog.getByText('Riders in one category are placed against each other.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByText('A group of riders who compete against each other')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the guide stays closed until asked and can be turned off', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('dialog', { name: 'Create the event' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.locator('summary', { hasText: 'Help for this page' }).click();
  await page.getByRole('button', { name: 'Guide me' }).click();
  const guide = page.getByRole('dialog', { name: 'Create the event' });
  await expect(guide.getByText('Name the race day and add one wave for each start.')).toBeVisible();
  await expect(guide.getByText('Job 2 of 7')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await guide.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Sign in' }).getByRole('button', { name: 'Next' }).click();

  for (const title of ['Import riders', 'Set who can see it', 'Record the gun time', 'Record finishers', 'Review, then release']) {
    await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  }
  await page.getByRole('dialog', { name: 'Review, then release' }).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog', { name: 'Review, then release' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show the guide again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guide me' })).toHaveCount(0);

  await page.reload();
  await page.locator('summary', { hasText: 'Help for this page' }).click();
  await page.getByRole('button', { name: 'Show the guide again' }).click();
  await expect(page.getByRole('dialog', { name: 'Create the event' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Create the event' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show the guide again' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a wide window shows the help beside the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/admin/events/new');
  await expect(page.getByRole('heading', { name: 'What this page does' })).toBeVisible();
  await page.getByRole('button', { name: 'Category', exact: true }).click();
  await expect(page.getByText('A group of riders who compete against each other')).toBeVisible();
  await page.getByRole('button', { name: 'Guide me' }).click();
  await expect(page.getByRole('dialog', { name: 'Create the event' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Create the event' })).toHaveCount(0);
});

test('staff pages keep their help on a phone in the night theme', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => localStorage.setItem('race-results-theme', 'dark'));
  for (const path of ['/admin/import', '/admin/events/visibility', '/start', '/time', '/time/not-a-race/review']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('summary', { hasText: 'Help for this page' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  await expect(page.getByRole('heading', { name: 'Wave review' })).toBeVisible();
  await page.locator('summary', { hasText: 'Help for this page' }).click();
  const waveHelp = page.getByRole('complementary', { name: 'Help for Wave review' });
  await expect(waveHelp).toContainText('Corrections and rulings are under Fix something, and device checks are under More checks.');
  await expect(waveHelp).toContainText('An official signs it off after that.');
  await waveHelp.getByRole('button', { name: 'Wave', exact: true }).click();
  await expect(page.getByRole('tooltip').getByText('A group that starts at the same moment.')).toBeVisible();
  await page.goto('/start');
  await expect(page.getByRole('heading', { name: 'Start a wave' })).toBeVisible();
  await page.locator('summary', { hasText: 'Help for this page' }).click();
  await page.getByRole('button', { name: 'Guide me' }).click();
  await expect(page.getByRole('dialog', { name: 'Record the gun time' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
