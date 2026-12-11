// @covers src/app/time/capture-form.tsx
// @covers src/app/time/capture-form.module.css
// @covers src/app/time/timing-console.tsx
// @covers src/app/time/timing-console.module.css
// @covers src/app/globals.css
import { expect, test, type Locator, type Page } from '@playwright/test';

const operatorId = '00000000-0000-4000-8000-000000000001';

const ink = 'rgb(11, 11, 12)';
const onInk = 'rgb(255, 255, 255)';
const surface = 'rgb(255, 255, 255)';
const band = 'rgb(31, 79, 216)';
const onBand = 'rgb(255, 255, 255)';
const darkInk = 'rgb(241, 243, 246)';
const darkSurface = 'rgb(22, 26, 33)';
const darkBand = 'rgb(61, 106, 240)';

const juniorWave = {
  race_id: 'fixture-wave',
  device_id: 'fixture-device',
  event_name: 'Fixture Criterium',
  wave_name: 'Junior wave',
  active_from_ms: 0,
  role: 'primary',
};

async function signInTimer(page: Page) {
  await page.addInitScript((id: string) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id, aud: 'authenticated' },
    }));
  }, operatorId);
}

async function openConsole(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await signInTimer(page);
  const now = Date.now();
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [{ ...juniorWave, gun_time_ms: now - 5_000 }],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: now }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
  await page.goto('/time/fixture-wave');
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
}

function capture(page: Page) {
  return page.getByRole('region', { name: 'Record a crossing' });
}

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

test('the capture area prints as a race number and the numerals shrink as digits are added @smoke', async ({ page }) => {
  await openConsole(page, { width: 320, height: 800 });
  const region = capture(page);
  const panel = region.locator('form').locator('..');
  const plate = panel.locator('p[aria-hidden="true"]');

  // The band names the event and wave on the plate, and stays out of the accessible name.
  await expect(plate).toBeVisible();
  await expect(plate).toHaveText('Fixture Criterium · Junior wave');
  await expect(plate).toHaveCSS('background-color', band);
  await expect(plate).toHaveCSS('color', onBand);
  await expect(plate).toHaveCSS('text-transform', 'uppercase');
  // Only the band is in capitals; the field's own label stays in plain case.
  await expect(region.getByText('Bib number', { exact: true })).toHaveCSS('text-transform', 'none');
  await expect(panel).toHaveCSS('border-top-width', '6px');
  await expect(panel).toHaveCSS('border-top-color', band);
  await expect(panel).toHaveCSS('border-left-width', '2px');
  await expect(panel).toHaveCSS('border-right-width', '2px');
  await expect(panel).toHaveCSS('border-left-color', ink);
  await expect(panel).toHaveCSS('background-color', surface);

  const bib = region.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('7');
  const shortSize = parseFloat(await bib.evaluate((field) => getComputedStyle(field).fontSize));
  await bib.fill('2147483647');
  const longSize = parseFloat(await bib.evaluate((field) => getComputedStyle(field).fontSize));
  // Three digits keep the design size (at least 3.75rem). Ten digits step down, still at a readable floor.
  expect(shortSize).toBeGreaterThanOrEqual(60);
  expect(longSize).toBeLessThan(shortSize);
  expect(longSize).toBeGreaterThanOrEqual(28);
  await expect(bib).toHaveCSS('font-weight', '900');
  await expect(bib).toHaveCSS('text-align', 'center');

  const record = region.getByRole('button', { name: 'Record bib' });
  const unknown = region.getByRole('button', { name: 'Unknown rider' });
  await expect(record).toHaveCSS('background-color', ink);
  await expect(record).toHaveCSS('color', onInk);
  await expect(unknown).toHaveCSS('border-top-width', '2px');
  await expect(unknown).toHaveCSS('border-top-color', ink);
  await expect(unknown).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(unknown).toHaveCSS('font-weight', '800');

  const backspace = region.getByRole('button', { name: 'Backspace' });
  await expect(backspace.locator('svg')).toBeVisible();
  const backspaceWord = backspace.locator('.visually-hidden');
  await expect(backspaceWord).toHaveText('Backspace');
  const word = await box(backspaceWord);
  expect(word.width).toBeLessThanOrEqual(1);
  expect(word.height).toBeLessThanOrEqual(1);

  await expect(page.getByRole('heading', { name: 'Junior wave' })).toHaveCSS('font-weight', '900');
  const waveTime = page.getByText('Wave time').locator('strong');
  await expect(waveTime).toHaveCSS('font-weight', '900');
  // Below 40rem the wave time stays the numeric size, with the numeric tracking.
  const phoneFigure = await waveTime.evaluate((node) => {
    const style = getComputedStyle(node);
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return { size: parseFloat(style.fontSize), tracking: parseFloat(style.letterSpacing), root };
  });
  expect(phoneFigure.size).toBeCloseTo(phoneFigure.root * 1.25, 0);
  expect(phoneFigure.tracking).toBeGreaterThan(0);

  await expect(record).toBeEnabled();
  await bib.fill('42');
  await record.click();
  const item = page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem');
  await expect(item).toHaveText('Bib 42');
  const chip = item.locator('.bib');
  await expect(chip).toHaveText('42');
  await expect(chip).toHaveCSS('border-top-width', '5px');
  await expect(chip).toHaveCSS('border-top-color', band);
  await expect(chip).toHaveCSS('border-left-width', '2px');
  await expect(chip).toHaveCSS('border-left-color', ink);
  await expect(chip).toHaveCSS('background-color', surface);
  await expect(chip).toHaveCSS('font-weight', '900');
  await expect(chip).toHaveCSS('overflow-wrap', 'anywhere');
  const hiddenBib = item.locator('.visually-hidden');
  await expect(hiddenBib).toHaveText('Bib');
  const hidden = await box(hiddenBib);
  expect(hidden.width).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(panel).toHaveCSS('border-top-color', darkBand);
  await expect(panel).toHaveCSS('border-left-color', darkInk);
  await expect(panel).toHaveCSS('background-color', darkSurface);
  await expect(plate).toHaveCSS('background-color', darkBand);
  await expect(chip).toHaveCSS('border-top-color', darkBand);
  await expect(chip).toHaveCSS('background-color', darkSurface);
});

test('enlarged text keeps the capped gutter and gives Record bib its own row @smoke', async ({ page }) => {
  await openConsole(page, { width: 320, height: 800 });
  const region = capture(page);
  const digit = region.getByRole('group', { name: 'Bib keypad' }).getByRole('button', { name: '1', exact: true });
  const record = region.getByRole('button', { name: 'Record bib' });
  const digitAtDefault = await box(digit);
  const recordAtDefault = await box(record);
  // At the phone's normal text size the submit key shares the last row with Backspace and 0.
  expect(Math.abs(recordAtDefault.width - digitAtDefault.width)).toBeLessThanOrEqual(16);
  expect(recordAtDefault.x).toBeGreaterThan(digitAtDefault.x + digitAtDefault.width);

  await page.addStyleTag({ content: 'html { font-size: 32px; }' });
  const main = page.getByRole('main');
  await expect(main).toHaveCSS('padding-left', '24px');
  await expect(main).toHaveCSS('padding-right', '24px');
  const strip = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Junior wave' }) });
  await expect(strip).toHaveCSS('padding-left', '24px');
  await expect(strip).toHaveCSS('padding-right', '24px');
  await expect(region.locator('form')).toHaveCSS('padding-left', '16px');
  await expect(region.locator('form')).toHaveCSS('padding-right', '16px');

  const digitAtLarge = await box(digit);
  const recordAtLarge = await box(record);
  expect(Math.abs(recordAtLarge.x - digitAtLarge.x)).toBeLessThanOrEqual(2);
  expect(recordAtLarge.width).toBeGreaterThan(digitAtLarge.width * 2);
  expect(recordAtLarge.y).toBeGreaterThanOrEqual(digitAtLarge.y + digitAtLarge.height - 1);

  await region.getByRole('textbox', { name: 'Bib number' }).fill('2147483647');
  await expect(record).toBeEnabled();
  await record.click();
  const item = page.getByRole('list', { name: 'Recent queued crossings' }).getByRole('listitem');
  await expect(item).toHaveText('Bib 2147483647');
  const list = page.getByRole('list', { name: 'Recent queued crossings' });
  await expect(list).toHaveCSS('padding-left', '32px');
  const chip = await box(item.locator('.bib'));
  const row = await box(item);
  // A ten-digit chip wraps inside its row instead of widening the page.
  expect(chip.x + chip.width).toBeLessThanOrEqual(row.x + row.width + 1);
  expect(chip.x).toBeGreaterThanOrEqual(row.x - 1);
});

test('a wide console places the race-number panel beside the crossings', async ({ page }) => {
  await openConsole(page, { width: 1100, height: 800 });
  await expect(page.getByRole('main')).toHaveCSS('max-width', '1152px');

  const region = capture(page);
  const bib = region.getByRole('textbox', { name: 'Bib number' });
  await bib.fill('7');
  const rootPx = parseFloat(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize));
  const shortSize = parseFloat(await bib.evaluate((field) => getComputedStyle(field).fontSize));
  // A short bib may print up to 9rem here, larger than the previous 6.5rem ceiling.
  expect(shortSize).toBeGreaterThan(rootPx * 6.5);
  expect(shortSize).toBeLessThanOrEqual(rootPx * 9 + 0.5);
  await bib.fill('2147483647');
  const longSize = parseFloat(await bib.evaluate((field) => getComputedStyle(field).fontSize));
  expect(longSize).toBeLessThan(shortSize);

  const waveTime = page.getByText('Wave time').locator('strong');
  const wideFigure = await waveTime.evaluate((node) => {
    const style = getComputedStyle(node);
    const probe = document.createElement('span');
    probe.style.fontSize = 'var(--text-xl)';
    document.body.append(probe);
    const xl = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return { size: parseFloat(style.fontSize), tracking: parseFloat(style.letterSpacing), xl };
  });
  expect(wideFigure.size).toBeCloseTo(wideFigure.xl, 0);
  expect(wideFigure.size).toBeGreaterThan(rootPx * 1.25);
  expect(wideFigure.tracking).toBeLessThan(0);

  const record = region.getByRole('button', { name: 'Record bib' });
  await bib.fill('42');
  await expect(record).toBeEnabled();
  await record.click();
  await expect(page.getByRole('list', { name: 'Recent queued crossings' })).toBeVisible();

  const panel = region.locator('form').locator('..');
  const lists = panel.locator('xpath=following-sibling::*[1]');
  const panelBox = await box(panel);
  const listsBox = await box(lists);
  expect(listsBox.x).toBeGreaterThanOrEqual(panelBox.x + panelBox.width - 1);
  expect(Math.abs(listsBox.y - panelBox.y)).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 800, height: 800 });
  const panelNarrow = await box(panel);
  const listsNarrow = await box(lists);
  expect(listsNarrow.y).toBeGreaterThanOrEqual(panelNarrow.y + panelNarrow.height - 1);
});
