// @covers src/app/globals.css
// @covers src/app/time/end-wave-control.module.css
// Shared button press feedback, and hover tints only on a real pointer.
import { expect, test, type Locator, type Page } from '@playwright/test';

const operatorId = '00000000-0000-4000-8000-000000000001';

const juniorWave = {
  race_id: 'fixture-wave',
  device_id: 'fixture-device',
  event_name: 'Fixture Criterium',
  wave_name: 'Junior wave',
  active_from_ms: 0,
  role: 'primary',
};

type Paint = {
  filter: string;
  boxShadow: string;
  pressedShadow: string;
  background: string;
  color: string;
  animationName: string;
  transitionDuration: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

async function paint(locator: Locator): Promise<Paint> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const probe = document.createElement('div');
    probe.style.boxShadow = getComputedStyle(document.documentElement).getPropertyValue('--shadow-pressed').trim();
    document.body.append(probe);
    const pressedShadow = getComputedStyle(probe).boxShadow;
    probe.remove();
    return {
      filter: style.filter,
      boxShadow: style.boxShadow,
      pressedShadow,
      background: style.backgroundColor,
      color: style.color,
      animationName: style.animationName,
      transitionDuration: style.transitionDuration,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    };
  });
}

function expectInstant(painted: Pick<Paint, 'animationName' | 'transitionDuration'>) {
  expect(painted.animationName).toBe('none');
  for (const part of painted.transitionDuration.split(',')) expect(part.trim()).toBe('0s');
}

function expectSameBox(before: Paint, during: Paint) {
  expect(during.x).toBeCloseTo(before.x, 1);
  expect(during.y).toBeCloseTo(before.y, 1);
  expect(during.width).toBeCloseTo(before.width, 1);
  expect(during.height).toBeCloseTo(before.height, 1);
}

async function tokenColor(page: Page, name: string) {
  return page.evaluate((token) => {
    const probe = document.createElement('div');
    probe.style.background = getComputedStyle(document.documentElement).getPropertyValue(token);
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, name);
}

async function pointerDown(page: Page, locator: Locator, insetX: number) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('control has no box');
  const point = { x: box.x + insetX, y: box.y + box.height / 2 };
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  return point;
}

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

async function stubTiming(page: Page) {
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: [juniorWave] }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));
}

async function openWave(page: Page) {
  await signInTimer(page);
  await stubTiming(page);
  await page.goto('/time/fixture-wave');
  await expect(page.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  await expect(capture.getByRole('group', { name: 'Bib keypad' })).toBeVisible();
  return capture;
}

test('a press darkens the main button without moving it, and hover tints a fine pointer @smoke', async ({ page }) => {
  await page.goto('/sign-in');
  const send = page.getByRole('button', { name: 'Send code' });
  await expect(send).toBeEnabled();
  expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)).toBe(true);

  const rules = await page.evaluate(() => {
    const found: { media: string | null; selector: string; cssText: string }[] = [];
    function walk(list: CSSRuleList, media: string | null) {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule) found.push({ media, selector: rule.selectorText, cssText: rule.cssText });
        else if (rule instanceof CSSMediaRule) walk(rule.cssRules, rule.conditionText);
        else if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules, media);
      }
    }
    for (const sheet of document.styleSheets) {
      try { walk(sheet.cssRules, null); } catch { /* ignore sheets the page cannot read */ }
    }
    return found;
  });
  const pressed = rules.find((rule) => rule.selector === 'button:active:not(:disabled)');
  expect(pressed).toBeDefined();
  expect(pressed?.media).toBeNull();
  expect(pressed?.cssText).toContain('brightness(0.9)');
  expect(pressed?.cssText).toContain('--shadow-pressed');
  expect(pressed?.cssText).not.toContain('background');
  const hovers = rules.filter((rule) => rule.selector.includes(':hover') && rule.selector.includes('button'));
  expect(hovers.map((rule) => rule.selector).sort()).toEqual([
    '::file-selector-button:hover',
    'button.secondary:hover:not(:disabled):not([aria-pressed="true"])',
    'button:hover:not(:disabled)',
  ]);
  for (const rule of hovers) {
    expect(rule.media).toContain('hover: hover');
    expect(rule.media).toContain('pointer: fine');
  }

  const email = page.getByLabel('Email');
  const status = page.getByRole('status');
  expectInstant(await paint(email));
  expectInstant(await paint(status));
  expectInstant(await paint(send));

  const accent = await tokenColor(page, '--color-accent');
  const accentStrong = await tokenColor(page, '--color-accent-strong');
  await send.scrollIntoViewIfNeeded();
  const before = await paint(send);
  expect(before.background).toBe(accent);
  expect(before.filter).toBe('none');
  expect(before.boxShadow).toBe('none');

  await pointerDown(page, send, 2);
  const during = await paint(send);
  expect(during.filter).toBe('brightness(0.9)');
  expect(during.boxShadow).toBe(during.pressedShadow);
  expect(during.pressedShadow).not.toBe('none');
  expect(during.background).toBe(accentStrong);
  expectSameBox(before, during);
  expectInstant(during);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect(page.getByLabel('Email')).toBeVisible();
  const released = await paint(send);
  expect(released.filter).toBe('none');
  expect(released.boxShadow).toBe('none');

  await send.hover();
  expect((await paint(send)).background).toBe(accentStrong);
  await page.mouse.move(0, 0);
  expect((await paint(send)).background).toBe(accent);
});

test('a keypad key darkens in place, a disabled key does not, and the digit still records @smoke', async ({ page }) => {
  const capture = await openWave(page);
  const keypad = capture.getByRole('group', { name: 'Bib keypad' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  const status = capture.getByRole('status');
  const backspace = keypad.getByRole('button', { name: 'Backspace', exact: true });
  const digit = keypad.getByRole('button', { name: '1', exact: true });
  await expect(backspace).toBeDisabled();
  await expect(digit).toBeEnabled();
  expectInstant(await paint(bib));
  expectInstant(await paint(status));

  await backspace.scrollIntoViewIfNeeded();
  const disabledBefore = await paint(backspace);
  await pointerDown(page, backspace, 2);
  const disabledDuring = await paint(backspace);
  expect(disabledDuring.filter).toBe('none');
  expect(disabledDuring.boxShadow).toBe('none');
  expect(disabledDuring.background).toBe(disabledBefore.background);
  expect(disabledDuring.filter).toBe(disabledBefore.filter);
  expect(disabledDuring.boxShadow).toBe(disabledBefore.boxShadow);
  expectSameBox(disabledBefore, disabledDuring);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect(bib).toHaveValue('');

  const surface = await tokenColor(page, '--color-surface');
  await digit.scrollIntoViewIfNeeded();
  const before = await paint(digit);
  // Keypad keys rest on the page ground, like the blank cells of a number board.
  expect(before.background).toBe(await tokenColor(page, '--color-bg'));
  expect(before.filter).toBe('none');
  const point = await pointerDown(page, digit, 2);
  const during = await paint(digit);
  expect(during.filter).toBe('brightness(0.9)');
  expect(during.boxShadow).toBe(during.pressedShadow);
  expect(during.background).toBe(surface);
  expectSameBox(before, during);
  expect(point.x).toBeGreaterThanOrEqual(during.x);
  expect(point.x).toBeLessThanOrEqual(during.x + during.width);
  await page.mouse.up();
  await expect(bib).toHaveValue('1');
  const released = await paint(digit);
  expect(released.filter).toBe('none');
  expect(released.boxShadow).toBe('none');

  const other = keypad.getByRole('button', { name: '2', exact: true });
  await other.hover();
  expect((await paint(other)).background).toBe(surface);
  await page.mouse.move(0, 0);
  expect((await paint(other)).background).toBe(before.background);
});

test('the white end-wave control keeps dark text on a light fill when hovered @smoke', async ({ page }) => {
  await openWave(page);
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  await expect(end).toBeEnabled();
  const surface = await tokenColor(page, '--color-surface');
  const pageBg = await tokenColor(page, '--color-bg');
  const text = await tokenColor(page, '--color-text');
  const accentStrong = await tokenColor(page, '--color-accent-strong');
  expect((await paint(end)).background).toBe(surface);
  await end.hover();
  const hovered = await end.evaluate((button) => {
    const style = getComputedStyle(button);
    return { background: style.backgroundColor, color: style.color };
  });
  expect(hovered.background).toBe('rgb(238, 240, 242)');
  expect(hovered.background).toBe(pageBg);
  expect(hovered.background).not.toBe(accentStrong);
  expect(hovered.color).toBe('rgb(11, 11, 12)');
  expect(hovered.color).toBe(text);
  await page.mouse.move(0, 0);
  const resting = await paint(end);
  expect(resting.background).toBe(surface);
  expect(resting.color).toBe(text);
});

test('the white reopen control keeps dark text on a light fill when hovered', async ({ page }) => {
  await openWave(page);
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  await expect(end).toBeEnabled();
  await end.dispatchEvent('click', { detail: 0 });
  const reopen = page.getByRole('button', { name: 'Reopen wave' });
  await expect(reopen).toBeEnabled();
  const surface = await tokenColor(page, '--color-surface');
  const pageBg = await tokenColor(page, '--color-bg');
  const text = await tokenColor(page, '--color-text');
  const accentStrong = await tokenColor(page, '--color-accent-strong');
  expect((await paint(reopen)).background).toBe(surface);
  await reopen.hover();
  const hovered = await paint(reopen);
  expect(hovered.background).toBe(pageBg);
  expect(hovered.background).not.toBe(accentStrong);
  expect(hovered.color).toBe(text);
  await page.mouse.move(0, 0);
  const resting = await paint(reopen);
  expect(resting.background).toBe(surface);
  expect(resting.color).toBe(text);
});

test('a disabled end-wave control keeps its white fill when hovered', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      if (name !== 'race-results-timing-outbox') return nativeOpen(name, version);
      const request = { error: new DOMException('The timing database is unavailable', 'UnknownError') } as IDBOpenDBRequest;
      Object.defineProperty(request, 'onerror', {
        configurable: true,
        set(handler: ((this: IDBOpenDBRequest, event: Event) => void) | null) {
          queueMicrotask(() => handler?.call(request, new Event('error')));
        },
      });
      return request;
    };
  });
  await openWave(page);
  const end = page.getByRole('button', { name: 'Hold to end wave' });
  await expect(end).toBeDisabled();
  const surface = await tokenColor(page, '--color-surface');
  const pageBg = await tokenColor(page, '--color-bg');
  const text = await tokenColor(page, '--color-text');
  const accentStrong = await tokenColor(page, '--color-accent-strong');
  const before = await paint(end);
  expect(before.background).toBe(surface);
  expect(before.color).toBe(text);
  await end.hover();
  const hovered = await paint(end);
  expect(hovered.background).toBe(surface);
  expect(hovered.background).not.toBe(pageBg);
  expect(hovered.background).not.toBe(accentStrong);
  expect(hovered.color).toBe(text);
});

test.describe('touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('hover tints stay off a touch screen, including after a keypad tap @smoke', async ({ page, context }) => {
    await page.goto('/sign-in');
    expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)).toBe(false);
    const send = page.getByRole('button', { name: 'Send code' });
    await expect(send).toBeEnabled();
    const accent = await tokenColor(page, '--color-accent');
    expect((await paint(send)).background).toBe(accent);
    await send.hover();
    expect((await paint(send)).background).toBe(accent);
    expect((await paint(send)).filter).toBe('none');

    const timing = await context.newPage();
    await signInTimer(timing);
    await stubTiming(timing);
    await timing.goto('/time/fixture-wave');
    const capture = timing.getByRole('region', { name: 'Record a crossing' });
    const keypad = capture.getByRole('group', { name: 'Bib keypad' });
    await expect(keypad).toBeVisible();
    const digit = keypad.getByRole('button', { name: '1', exact: true });
    const resting = (await paint(digit)).background;
    expect(resting).toBe('rgb(238, 240, 242)');
    await digit.hover();
    expect((await paint(digit)).background).toBe(resting);
    await digit.tap();
    await expect(capture.getByRole('textbox', { name: 'Bib number' })).toHaveValue('1');
    const afterTap = await paint(digit);
    expect(afterTap.background).toBe(resting);
    expect(afterTap.filter).toBe('none');
    expect(afterTap.boxShadow).toBe('none');

    const end = timing.getByRole('button', { name: 'Hold to end wave' });
    await expect(end).toBeEnabled();
    const surface = await tokenColor(timing, '--color-surface');
    const pageBg = await tokenColor(timing, '--color-bg');
    const accentStrong = await tokenColor(timing, '--color-accent-strong');
    const text = await tokenColor(timing, '--color-text');
    expect((await paint(end)).background).toBe(surface);
    await end.hover();
    const hoveredEnd = await paint(end);
    expect(hoveredEnd.background).toBe(surface);
    expect(hoveredEnd.background).not.toBe(pageBg);
    expect(hoveredEnd.background).not.toBe(accentStrong);
    expect(hoveredEnd.color).toBe(text);
  });
});
