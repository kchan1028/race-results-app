// @covers src/app/(public)/**
// @covers src/content/help.ts
import { spawn, type ChildProcess } from 'node:child_process';

import { expect, test, type Page } from '@playwright/test';

import { pages } from '../../src/content/help';
import { ids } from './public-official-label-fixtures.mjs';

const pendingCopy = 'Results will appear here when they’re available.';
const mayChange = 'Placings may change after official review.';

let driver: ChildProcess | undefined;
let origin = '';
let driverStderr = '';

function tag(page: Page, name: RegExp | string) {
  return page.getByRole('link', { name }).locator('.result-tag');
}

test.beforeAll(async () => {
  driver = spawn(process.execPath, [
    '--experimental-strip-types',
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    '--import', './tests/e2e/public-official-label-register.mjs',
    'tests/e2e/public-official-label-driver.mjs',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  driver.stderr?.on('data', (chunk: Buffer) => {
    driverStderr += chunk.toString();
  });
  origin = await new Promise<string>((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`The public label driver did not start.\n${driverStderr}\n${output}`)), 20_000);
    driver?.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/READY (\S+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
    driver?.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The public label driver exited ${code}.\n${driverStderr}\n${output}`));
    });
  });
});

test.afterAll(() => {
  if (driver && driver.exitCode === null) driver.kill();
});

test('an event list says results are available, not provisional or official @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const response = await page.goto(`${origin}/events`);
  expect(response?.status()).toBe(200);

  const published = tag(page, /Harbour Crit/);
  await expect(published).toHaveText('Results available');
  await expect(published).toHaveAttribute('data-status', 'available');
  await expect(published).not.toHaveAttribute('data-published');
  await expect(published).toHaveCSS('color', 'rgb(71, 76, 85)');

  const quiet = tag(page, /Quiet Road Race/);
  await expect(quiet).toHaveText('Results pending');
  await expect(quiet).toHaveAttribute('data-status', 'pending');
  await expect(page.getByText('Provisional results')).toHaveCount(0);
  await expect(page.getByText('Official results')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('each wave says pending, provisional, or official, and only official drops the warning @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${origin}/e/${ids.eventId}`);

  const morning = tag(page, /Morning wave/);
  const afternoon = tag(page, /Afternoon wave/);
  const evening = tag(page, /Evening wave/);
  await expect(morning).toHaveText('Results pending');
  await expect(morning).toHaveAttribute('data-status', 'pending');
  await expect(afternoon).toHaveText('Provisional results');
  await expect(afternoon).toHaveAttribute('data-status', 'provisional');
  await expect(afternoon).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(afternoon).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  await expect(evening).toHaveText('Official results');
  await expect(evening).toHaveAttribute('data-status', 'official');
  await expect(evening).toHaveCSS('color', 'rgb(11, 92, 59)');
  await expect(evening).toHaveCSS('background-color', 'rgb(227, 243, 234)');

  await page.goto(`${origin}/e/${ids.eventId}/${ids.pendingWaveId}`);
  await expect(page.locator('.result-tag')).toHaveText('Results pending');
  await expect(page.locator('.result-tag')).toHaveAttribute('data-status', 'pending');
  await expect(page.getByText(pendingCopy)).toBeVisible();
  await expect(page.getByText(mayChange)).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(0);

  await page.goto(`${origin}/e/${ids.eventId}/${ids.provisionalWaveId}`);
  await expect(page.locator('.result-tag')).toHaveText('Provisional results');
  await expect(page.locator('.result-tag')).toHaveAttribute('data-status', 'provisional');
  await expect(page.getByText(mayChange)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Finish order for Women 35-44' })).toContainText('Fixture rider');
  await expect(page.getByRole('cell', { name: '0:00:05' })).toBeVisible();

  await page.goto(`${origin}/e/${ids.eventId}/${ids.officialWaveId}`);
  await expect(page.locator('.result-tag')).toHaveText('Official results');
  await expect(page.locator('.result-tag')).toHaveAttribute('data-status', 'official');
  await expect(page.locator('.result-tag')).not.toHaveAttribute('data-published');
  await expect(page.getByText(mayChange)).toHaveCount(0);
  await expect(page.getByText(pendingCopy)).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Finish order for Women 35-44' })).toContainText('Red team');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('series standings stay provisional while each event says only whether results are out @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${origin}/series/${ids.seriesId}/standings`);

  const standings = page.locator('.result-tag', { hasText: 'Provisional standings' });
  await expect(standings).toHaveAttribute('data-status', 'provisional');
  await expect(standings).not.toHaveAttribute('data-published');
  await expect(standings).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(page.getByText('Points come from released results and may change after official review.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Standings for Women 35-44' })).toContainText('Fixture rider');
  await expect(page.getByText('Official results')).toHaveCount(0);
  await expect(page.getByText('Provisional results')).toHaveCount(0);

  const counted = tag(page, /Harbour Crit/);
  const quiet = tag(page, /Quiet Road Race/);
  await expect(counted).toHaveText('Results available');
  await expect(counted).toHaveAttribute('data-status', 'available');
  await expect(page.getByText('2× points')).toBeVisible();
  await expect(quiet).toHaveText('Results pending');
  await expect(quiet).toHaveAttribute('data-status', 'pending');
});

test('public results help tells riders to wait until the page says Official results', () => {
  expect(pages.publicResults.does).toBe(
    'This page is what riders see. It lists one category at a time. Placings can change until the page says Official results.',
  );
});
