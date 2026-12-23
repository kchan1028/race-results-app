// @covers src/app/globals.css
// @covers src/app/review/page.tsx
// @covers src/app/sign-in/sign-in-form.tsx
// @covers src/app/time/timing-console.tsx
// @covers src/app/time/**/review/wave-review.tsx
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openReviewFolds } from './wave-review-folds';

const ink = 'rgb(11, 11, 12)';
const muted = 'rgb(71, 76, 85)';
const rule = 'rgb(215, 219, 224)';
const surface = 'rgb(255, 255, 255)';
const band = 'rgb(31, 79, 216)';
const darkInk = 'rgb(241, 243, 246)';
const darkMuted = 'rgb(179, 186, 198)';
const darkRule = 'rgb(43, 49, 60)';
const darkSurface = 'rgb(22, 26, 33)';
const darkBand = 'rgb(61, 106, 240)';

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated', email: 'official@example.test' },
  })));
}

async function drawnChevron(link: Locator) {
  return link.evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    const linkBox = element.getBoundingClientRect();
    const width = parseFloat(style.width);
    const right = parseFloat(style.right);
    return {
      content: style.content,
      position: style.position,
      width: parseFloat(style.width),
      height: parseFloat(style.height),
      borderTopWidth: style.borderTopWidth,
      borderRightWidth: style.borderRightWidth,
      borderBottomWidth: style.borderBottomWidth,
      borderLeftWidth: style.borderLeftWidth,
      borderTopStyle: style.borderTopStyle,
      borderRightStyle: style.borderRightStyle,
      borderTopColor: style.borderTopColor,
      right: style.right,
      inside: right + width < linkBox.width,
    };
  });
}

async function expectDestinationLink(link: Locator) {
  await expect(link).toHaveCSS('color', ink);
  await expect(link).toHaveCSS('font-weight', '600');
  await expect(link).toHaveCSS('text-decoration-line', 'none');
  await expect(link).toHaveCSS('min-height', '44px');
  await expect(link).toHaveCSS('padding-top', '16px');
  await expect(link).toHaveCSS('padding-right', '32px');
  await expect(link).toHaveCSS('padding-bottom', '16px');
  await expect(link).toHaveCSS('padding-left', '4px');
  await expect(link).toHaveCSS('border-bottom-width', '1px');
  await expect(link).toHaveCSS('border-bottom-style', 'solid');
  await expect(link).toHaveCSS('border-bottom-color', rule);
  await expect(link).toHaveCSS('overflow-wrap', 'anywhere');
  const chevron = await drawnChevron(link);
  expect(chevron).toMatchObject({
    content: '""',
    position: 'absolute',
    borderTopWidth: '2px',
    borderRightWidth: '2px',
    borderBottomWidth: '0px',
    borderLeftWidth: '0px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderTopColor: ink,
    right: '8px',
    inside: true,
  });
  // 0.55rem draws the chevron; the used size is subpixel, so match the length rather than one rounded pixel.
  expect(chevron.width).toBeCloseTo(8.8, 1);
  expect(chevron.height).toBeCloseTo(8.8, 1);
}

test('signed-in destinations are ruled links with a chevron and no underline @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)).toBe(true);
  await signIn(page);
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['start', 'time', 'review'] }));
  await page.route('**/rest/v1/rpc/list_my_review_waves', (route) => route.fulfill({
    json: [
      {
        race_id: 'fixture-review-wave',
        wave_name: 'Junior criterium',
        event_name: 'Fixture Omnium Spring Weekend',
        event_date: '2030-04-07',
      },
      {
        race_id: 'fixture-review-long',
        wave_name: 'JuniorCriteriumWaveNameThatCannotBreakOnSpacesAtThreeHundredTwenty',
        event_name: 'Fixture Omnium Spring Weekend',
        event_date: '2030-04-07',
      },
    ],
  }));
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({
    json: [
      {
        race_id: 'fixture-junior',
        device_id: 'fixture-device',
        event_name: 'Fixture Criterium',
        wave_name: 'Junior wave',
        active_from_ms: 0,
        role: 'primary',
      },
      {
        race_id: 'fixture-masters',
        device_id: 'fixture-device-2',
        event_name: 'Fixture Omnium',
        wave_name: 'Masters wave',
        active_from_ms: 0,
        role: 'primary',
      },
    ],
  }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));

  await page.goto('/sign-in');
  // The signed-in page is the staff hub, so its tools carry a heading of their own.
  await expect(page.getByRole('heading', { name: 'Race-day tools', level: 2 })).toBeVisible();
  const tools = page.getByRole('navigation', { name: 'Staff tools' });
  await expect(tools).toHaveClass(/link-rows/);
  await expect(tools).toHaveCSS('max-width', '640px');
  await expect(tools).toHaveCSS('margin-top', '0px');
  await expect(tools).toHaveCSS('padding-left', '0px');
  await expect(tools).toHaveCSS('border-top-width', '1px');
  await expect(tools).toHaveCSS('border-top-color', rule);
  const start = tools.getByRole('link', { name: 'Start a wave' });
  await expectDestinationLink(start);
  await expect(start).toHaveAttribute('href', '/start');
  await start.hover();
  await expect(start).toHaveCSS('background-color', surface);

  await page.goto('/time');
  const timing = page.getByRole('main').getByRole('list');
  await expect(timing).toHaveClass(/link-rows/);
  await expect(timing).toHaveAttribute('role', 'list');
  await expect(timing).toHaveCSS('list-style-type', 'none');
  await expect(timing).toHaveCSS('padding-left', '0px');
  await expect(timing).toHaveCSS('max-width', '640px');
  const junior = timing.getByRole('link', { name: 'Fixture Criterium · Junior wave' });
  const masters = timing.getByRole('link', { name: 'Fixture Omnium · Masters wave' });
  await expect(junior).toHaveAttribute('href', '/time/fixture-junior');
  await expectDestinationLink(junior);
  await expect(junior).toHaveCSS('display', 'grid');
  await expect(junior).toHaveCSS('gap', '2px');
  await expect(timing.getByRole('listitem').nth(1)).toHaveCSS('margin-top', '0px');
  await masters.hover();
  await expect(masters).toHaveCSS('background-color', surface);

  await page.goto('/review');
  const waves = page.getByRole('list', { name: 'Waves to review' });
  await expect(waves).toHaveClass(/link-rows/);
  await expect(waves).toHaveAttribute('role', 'list');
  await expect(waves).toHaveCSS('list-style-type', 'none');
  await expect(waves).toHaveCSS('padding-left', '0px');
  await expect(waves).toHaveCSS('border-top-color', rule);
  const wave = waves.getByRole('link', { name: /Junior criterium.*Fixture Omnium Spring Weekend.*2030-04-07/ });
  await expect(wave).toHaveAttribute('href', '/time/fixture-review-wave/review');
  await expectDestinationLink(wave);
  await expect(wave).toHaveCSS('display', 'grid');
  await expect(wave).toHaveCSS('gap', '2px');
  const name = wave.locator('strong');
  await expect(name).toHaveText('Junior criterium');
  await expect(name).toHaveCSS('font-size', '20px');
  await expect(name).toHaveCSS('font-weight', '800');
  await expect(name).toHaveCSS('letter-spacing', '-0.2px');
  const detail = wave.locator('span');
  await expect(detail).toHaveText('Fixture Omnium Spring Weekend · 2030-04-07');
  await expect(detail).toHaveCSS('color', muted);
  await expect(detail).toHaveCSS('font-size', '14px');
  await expect(detail).toHaveCSS('font-weight', '400');
  await expect(waves.getByRole('listitem').nth(1)).toHaveCSS('margin-top', '0px');
  expect((await wave.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await wave.hover();
  await expect(wave).toHaveCSS('background-color', surface);

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(wave).toHaveCSS('color', darkInk);
  await expect(wave).toHaveCSS('border-bottom-color', darkRule);
  await expect(detail).toHaveCSS('color', darkMuted);
  await wave.hover();
  await expect(wave).toHaveCSS('background-color', darkSurface);
  const darkChevron = await drawnChevron(wave);
  expect(darkChevron.borderTopColor).toBe(darkInk);
});

test('finish order is ruled rows and each bib is a race-number chip @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signIn(page);
  const waveId = 'fixture-finish-order';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{
      discipline: 'road',
      gun_time_ms: 0,
      lap_confirmation: 'current',
      device_evidence: [],
      wave_bibs: [101, 102],
      crossings: [
        {
          race_id: waveId, crossing_id: 'unknown-1', version: 1, bib: null,
          state: 'accepted', deleted: false, captured_at_ms: 1_000,
          crossed_at_ms: 1_000, insert_before_crossing_id: null,
        },
        {
          race_id: waveId, crossing_id: 'cross-102', version: 1, bib: 102,
          state: 'accepted', deleted: false, captured_at_ms: 1_500,
          crossed_at_ms: null, insert_before_crossing_id: 'cross-101',
        },
        {
          race_id: waveId, crossing_id: 'cross-101', version: 1, bib: 101,
          state: 'accepted', deleted: false, captured_at_ms: 2_000,
          crossed_at_ms: 2_000, insert_before_crossing_id: null,
        },
      ],
    }],
  }));

  await page.goto(`/time/${waveId}/review`);
  const order = page.getByRole('list', { name: 'Finish order' });
  await expect(order).toHaveClass(/ruled-rows/);
  await expect(order).toHaveAttribute('role', 'list');
  await expect(order).toHaveJSProperty('tagName', 'OL');
  const rows = order.getByRole('listitem');
  await expect(rows).toHaveText(['Unknown rider', 'Bib 102 · No measured time', 'Bib 101']);

  const unknown = rows.nth(0);
  await expect(unknown.locator('.bib')).toHaveCount(0);
  await expect(unknown.locator('.visually-hidden')).toHaveCount(0);
  await expect(unknown).toHaveCSS('padding-top', '4px');
  await expect(unknown).toHaveCSS('padding-bottom', '4px');
  await expect(unknown).toHaveCSS('border-bottom-width', '1px');
  await expect(unknown).toHaveCSS('border-bottom-style', 'solid');
  await expect(unknown).toHaveCSS('border-bottom-color', rule);

  const placed = rows.nth(1);
  await expect(placed).toHaveCSS('margin-top', '0px');
  await expect(placed).toHaveCSS('border-bottom-color', rule);
  const hidden = placed.locator('.visually-hidden');
  await expect(hidden).toHaveText('Bib');
  const hiddenBox = await hidden.boundingBox();
  expect(hiddenBox?.width).toBeLessThanOrEqual(1);
  expect(hiddenBox?.height).toBeLessThanOrEqual(1);
  const chip = placed.locator('.bib');
  await expect(chip).toHaveText('102');
  await expect(chip).toHaveCSS('font-size', '20px');
  await expect(chip).toHaveCSS('font-weight', '900');
  await expect(chip).toHaveCSS('border-top-width', '5px');
  await expect(chip).toHaveCSS('border-top-color', band);
  await expect(chip).toHaveCSS('border-left-width', '2px');
  await expect(chip).toHaveCSS('border-left-color', ink);
  await expect(chip).toHaveCSS('background-color', surface);
  await expect(placed).toContainText('· No measured time');

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(chip).toHaveCSS('border-top-color', darkBand);
  await expect(chip).toHaveCSS('border-left-color', darkInk);
  await expect(chip).toHaveCSS('background-color', darkSurface);
  await expect(placed).toHaveCSS('border-bottom-color', darkRule);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('device evidence is ruled rows @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signIn(page);
  const waveId = 'fixture-device-evidence';
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{
      discipline: 'road',
      gun_time_ms: 0,
      lap_confirmation: 'current',
      device_evidence: [
        { device_id: 'matched1-device', status: 'matched' },
        { device_id: 'missing1-device', status: 'missing' },
      ],
      wave_bibs: [101],
      crossings: [],
    }],
  }));

  await page.goto(`/time/${waveId}/review`);
  await openReviewFolds(page);
  const evidence = page.getByRole('list', { name: 'Finish evidence by device' });
  await expect(evidence).toHaveClass(/ruled-rows/);
  await expect(evidence).toHaveAttribute('role', 'list');
  await expect(evidence).toHaveJSProperty('tagName', 'UL');
  const rows = evidence.getByRole('listitem');
  await expect(rows).toHaveText(['matched1 · Matched', 'missing1 · No finish report']);

  const first = rows.nth(0);
  await expect(first).toHaveCSS('padding-top', '4px');
  await expect(first).toHaveCSS('padding-bottom', '4px');
  await expect(first).toHaveCSS('border-bottom-width', '1px');
  await expect(first).toHaveCSS('border-bottom-style', 'solid');
  await expect(first).toHaveCSS('border-bottom-color', rule);

  const second = rows.nth(1);
  await expect(second).toHaveCSS('margin-top', '0px');
  await expect(second).toHaveCSS('border-bottom-color', rule);

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(first).toHaveCSS('border-bottom-color', darkRule);
  await expect(second).toHaveCSS('border-bottom-color', darkRule);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
