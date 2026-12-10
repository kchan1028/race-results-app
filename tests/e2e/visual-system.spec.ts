// @covers src/app/globals.css
// @covers src/app/layout.tsx
// @covers src/app/fonts/**
// @covers src/app/page.tsx
// @covers src/app/theme-toggle.tsx
// @covers src/app/time/timing-console.module.css
// @covers src/app/time/end-wave-control.module.css
// @covers src/app/time/capture-form.module.css
import { expect, test, type Page } from '@playwright/test';

const ground = 'rgb(238, 240, 242)';
const ink = 'rgb(11, 11, 12)';
const inkHover = 'rgb(43, 47, 54)';
const onInk = 'rgb(255, 255, 255)';
const surface = 'rgb(255, 255, 255)';
const band = 'rgb(31, 79, 216)';
const link = 'rgb(27, 71, 201)';
const rule = 'rgb(215, 219, 224)';
const border = 'rgb(107, 112, 121)';
const holdTrack = 'rgb(205, 210, 217)';
const disabledFill = 'rgb(225, 228, 232)';
const darkGround = 'rgb(13, 16, 21)';
const darkInk = 'rgb(241, 243, 246)';
const darkSurface = 'rgb(22, 26, 33)';
const darkBand = 'rgb(61, 106, 240)';
const darkLink = 'rgb(157, 183, 255)';
const darkDone = 'rgb(143, 224, 180)';
const darkDoneWash = 'rgb(25, 53, 40)';
const darkMuted = 'rgb(179, 186, 198)';
const darkRule = 'rgb(43, 49, 60)';
const darkHoldTrack = 'rgb(74, 82, 98)';
const darkDisabled = 'rgb(35, 40, 50)';
const darkAttentionWash = 'rgb(59, 47, 28)';
const darkCheckWash = 'rgb(35, 42, 51)';
const darkErrorWash = 'rgb(63, 34, 36)';
const darkSelection = 'rgb(43, 61, 107)';

function trackFonts(page: Page) {
  const local: string[] = [];
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    const isFont = request.resourceType() === 'font' || /\.woff2?$/i.test(url.pathname);
    if (!isFont) return;
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') local.push(url.href);
    else foreign.push(url.href);
  });
  return { local, foreign };
}

async function fontFaces(page: Page) {
  return page.evaluate(() => {
    const faces: { family: string; weight: string; src: string; url: string | null }[] = [];
    for (const sheet of document.styleSheets) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of rules) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const src = rule.style.getPropertyValue('src');
        const file = src.match(/url\(\s*["']?([^"')]+)/)?.[1];
        faces.push({
          family: rule.style.getPropertyValue('font-family').replaceAll('"', '').replaceAll("'", ''),
          weight: rule.style.getPropertyValue('font-weight'),
          src,
          // Relative URLs in a stylesheet resolve against that stylesheet, not the page.
          url: file ? new URL(file, sheet.href ?? document.baseURI).href : null,
        });
      }
    }
    return faces;
  });
}

async function bibPaint(page: Page) {
  return page.locator('main').evaluate((main) => {
    const bib = document.createElement('span');
    bib.className = 'bib';
    bib.textContent = '101';
    main.append(bib);
    const style = getComputedStyle(bib);
    const fontSize = parseFloat(style.fontSize);
    const painted = {
      display: style.display,
      background: style.backgroundColor,
      color: style.color,
      borderTopWidth: style.borderTopWidth,
      borderTopColor: style.borderTopColor,
      borderRightWidth: style.borderRightWidth,
      borderRightColor: style.borderRightColor,
      borderBottomWidth: style.borderBottomWidth,
      borderBottomColor: style.borderBottomColor,
      borderLeftWidth: style.borderLeftWidth,
      borderLeftColor: style.borderLeftColor,
      borderRadius: style.borderTopLeftRadius,
      fontWeight: style.fontWeight,
      variant: style.fontVariantNumeric,
      textAlign: style.textAlign,
      paddingTop: style.paddingTop,
      paddingLeft: parseFloat(style.paddingLeft),
      minInlineSize: parseFloat(style.minInlineSize),
      lineHeight: parseFloat(style.lineHeight),
      fontSize,
      family: style.fontFamily,
    };
    bib.remove();
    return painted;
  });
}

test('the home page is set in the local Archivo face, with an ink title @smoke', async ({ page }) => {
  const fonts = trackFonts(page);
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);

  const rootFamily = await page.locator('html').evaluate((root) => {
    const variable = getComputedStyle(root).getPropertyValue('--font-archivo').trim().replaceAll('"', '').replaceAll("'", '');
    const body = getComputedStyle(document.body).fontFamily.replaceAll('"', '').replaceAll("'", '');
    const title = getComputedStyle(document.querySelector('h1')!).fontFamily.replaceAll('"', '').replaceAll("'", '');
    return { variable, body, title };
  });
  const firstFace = rootFamily.variable.split(',')[0]?.trim() ?? '';
  expect(firstFace.length).toBeGreaterThan(0);
  expect(rootFamily.body.startsWith(firstFace)).toBe(true);
  expect(rootFamily.body).toContain('system-ui');
  expect(rootFamily.title).toBe(rootFamily.body);

  // The active face is the variable font file served by the app itself. Production builds name the
  // file by hash, so the test follows the @font-face rule rather than guessing a file name.
  const archivo = (await fontFaces(page)).find((face) => (
    face.family === firstFace && face.weight.replaceAll(' ', '') === '100900' && face.url?.endsWith('.woff2')
  ));
  expect(archivo?.url).toBeTruthy();
  expect(new URL(archivo!.url!).origin).toBe(new URL(page.url()).origin);
  expect((await page.request.get(archivo!.url!)).status()).toBe(200);
  expect(fonts.local).toContain(archivo!.url!);
  // A Google or other third-party font request would mean the build reached out.
  expect(fonts.foreign).toEqual([]);

  // The face the page renders with must be the loaded local Archivo face, not a fallback.
  const loaded = await page.evaluate(async (family) => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter((face) => face.family.replaceAll('"', '').replaceAll("'", '') === family)
      .map((face) => ({ status: face.status, weight: face.weight }));
  }, firstFace);
  expect(loaded.some((face) => face.status === 'loaded' && face.weight.replaceAll(' ', '') === '100900')).toBe(true);

  const title = page.getByRole('heading', { level: 1, name: 'Race Results App' });
  await expect(title).toHaveCSS('font-weight', '800');
  await expect(title).toHaveCSS('color', ink);
  await expect(page.locator('html')).toHaveCSS('background-color', ground);

  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await expect(toggle).toHaveCSS('color', ink);
  await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(toggle).toHaveCSS('border-top-color', ink);
  await expect(toggle).toHaveCSS('border-top-width', '1px');
});

test('a sign-in prompt uses the link style in both themes', async ({ page }) => {
  await page.goto('/review');
  const signIn = page.getByRole('link', { name: 'Sign in to review a wave' });
  const linkPaint = await signIn.evaluate((anchor) => {
    const style = getComputedStyle(anchor);
    return {
      color: style.color,
      thickness: style.textDecorationThickness,
      offset: parseFloat(style.textUnderlineOffset),
      fontSize: parseFloat(style.fontSize),
    };
  });
  expect(linkPaint.color).toBe(link);
  expect(linkPaint.thickness).toBe('1px');
  expect(linkPaint.offset).toBeCloseTo(linkPaint.fontSize * 0.2, 1);

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(signIn).toHaveCSS('color', darkLink);
});

test('a bib is a race number in daylight and at night @smoke', async ({ page }) => {
  await page.goto('/');
  const light = await bibPaint(page);
  expect(light.display).toBe('inline-block');
  expect(light.background).toBe(surface);
  expect(light.color).toBe(ink);
  expect(light.borderTopWidth).toBe('5px');
  expect(light.borderTopColor).toBe(band);
  expect(light.borderRightWidth).toBe('2px');
  expect(light.borderRightColor).toBe(ink);
  expect(light.borderBottomWidth).toBe('2px');
  expect(light.borderBottomColor).toBe(ink);
  expect(light.borderLeftWidth).toBe('2px');
  expect(light.borderLeftColor).toBe(ink);
  expect(light.borderRadius).toBe('3px');
  expect(light.fontWeight).toBe('900');
  expect(light.variant).toContain('tabular-nums');
  expect(light.textAlign).toBe('center');
  expect(light.paddingTop).toBe('0px');
  expect(light.paddingLeft).toBeCloseTo(light.fontSize * 0.4, 1);
  expect(light.minInlineSize).toBeCloseTo(light.fontSize * 2.75, 1);
  expect(light.lineHeight).toBeCloseTo(light.fontSize * 1.35, 1);

  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // The click leaves the pointer on the button, and the fine-pointer hover fill covers the pressed wash.
  await page.mouse.move(0, 0);

  // Switched on, the toggle is filled in ink with surface-coloured words.
  await expect(toggle).toHaveCSS('color', darkSurface);
  await expect(toggle).toHaveCSS('border-top-color', darkInk);
  await expect(toggle).toHaveCSS('background-color', darkInk);

  const night = await bibPaint(page);
  expect(night.background).toBe(darkSurface);
  expect(night.color).toBe(darkInk);
  expect(night.borderTopWidth).toBe('5px');
  expect(night.borderTopColor).toBe(darkBand);
  expect(night.borderRightWidth).toBe('2px');
  expect(night.borderRightColor).toBe(darkInk);
  expect(night.borderBottomWidth).toBe('2px');
  expect(night.borderBottomColor).toBe(darkInk);
  expect(night.borderLeftWidth).toBe('2px');
  expect(night.borderLeftColor).toBe(darkInk);
  expect(night.fontWeight).toBe('900');
  expect(night.family).toBe(light.family);

  const done = await page.locator('main').evaluate((main) => {
    const status = document.createElement('p');
    status.className = 'status';
    status.dataset.tone = 'done';
    status.textContent = 'Saved';
    const icon = document.createElement('span');
    icon.className = 'status-icon';
    status.prepend(icon);
    main.append(status);
    const word = getComputedStyle(status).color;
    const wash = getComputedStyle(icon).backgroundColor;
    status.remove();
    return { word, wash };
  });
  expect(done).toEqual({ word: darkDone, wash: darkDoneWash });
});

async function paintedToken(page: Page, name: string) {
  return page.evaluate((token) => {
    const probe = document.createElement('div');
    probe.style.background = getComputedStyle(document.documentElement).getPropertyValue(token);
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, name);
}

test('an ink action hovers darker, and night status washes stay on the night palette @smoke', async ({ page }) => {
  await page.goto('/sign-in');
  const send = page.getByRole('button', { name: 'Send code' });
  await expect(send).toBeEnabled();
  await expect(send).toHaveCSS('background-color', ink);
  await expect(send).toHaveCSS('color', onInk);
  await expect(send).toHaveCSS('border-top-color', ink);
  await expect(send).toHaveCSS('border-top-left-radius', '6px');

  await send.hover();
  await expect(send).toHaveCSS('background-color', inkHover);
  await page.mouse.move(0, 0);
  await expect(send).toHaveCSS('background-color', ink);

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.mouse.move(0, 0);
  await expect(page.locator('html')).toHaveCSS('background-color', darkGround);
  await expect(send).toHaveCSS('background-color', darkInk);
  await expect(send).toHaveCSS('color', darkGround);
  await send.hover();
  await expect(send).toHaveCSS('background-color', onInk);
  await page.mouse.move(0, 0);

  const title = page.getByRole('heading', { level: 1 });
  const selection = await title.evaluate((heading) => {
    const style = getComputedStyle(heading, '::selection');
    return { background: style.backgroundColor, color: style.color };
  });
  expect(selection).toEqual({ background: darkSelection, color: darkInk });

  // These washes only paint on a status row or a disabled sprint action, so the applied tokens are the check.
  expect(await paintedToken(page, '--color-disabled')).toBe(darkDisabled);
  expect(await paintedToken(page, '--color-attention-wash')).toBe(darkAttentionWash);
  expect(await paintedToken(page, '--color-check-wash')).toBe(darkCheckWash);
  expect(await paintedToken(page, '--color-error-wash')).toBe(darkErrorWash);
});

test('the timing strip, bib field and hold ring use the new hairline, border and track', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-access-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated' },
    }));
  });
  await page.route('**/rest/v1/rpc/list_my_timing_assignments', (route) => route.fulfill({ json: [{
    race_id: 'fixture-wave',
    device_id: 'fixture-device',
    event_name: 'Fixture Criterium',
    wave_name: 'Junior wave',
    active_from_ms: 0,
    role: 'primary',
  }] }));
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: Date.now() }));
  await page.route('**/rest/v1/crossings?*', (route) => route.abort('connectionreset'));

  await page.goto('/time/fixture-wave');
  const strip = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Junior wave' }) });
  await expect(strip).toBeVisible();
  await expect(strip).toHaveCSS('border-bottom-color', rule);
  await expect(strip).toHaveCSS('background-color', ground);
  await expect(page.getByText('Fixture Criterium', { exact: true })).toHaveCSS('color', 'rgb(71, 76, 85)');

  const bib = page.getByRole('textbox', { name: 'Bib number' });
  // The bib is printed on the race-number panel: no box, an ink rule underneath.
  await expect(bib).toHaveCSS('border-top-width', '0px');
  await expect(bib).toHaveCSS('border-bottom-width', '2px');
  await expect(bib).toHaveCSS('border-bottom-style', 'solid');
  await expect(bib).toHaveCSS('border-bottom-color', ink);
  await expect(bib).toHaveCSS('background-color', surface);

  const end = page.getByRole('button', { name: 'Hold to end wave' });
  const ring = await end.evaluate((button) => getComputedStyle(button, '::before').backgroundImage);
  expect(ring).toContain(ink);
  expect(ring).toContain(holdTrack);
  expect(await paintedToken(page, '--color-disabled')).toBe(disabledFill);

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await page.mouse.move(0, 0);
  await expect(strip).toHaveCSS('border-bottom-color', darkRule);
  await expect(strip).toHaveCSS('background-color', darkGround);
  await expect(page.getByText('Fixture Criterium', { exact: true })).toHaveCSS('color', darkMuted);
  // At night the printed bib keeps its rule underneath, now in the night ink.
  await expect(bib).toHaveCSS('border-bottom-width', '2px');
  await expect(bib).toHaveCSS('border-bottom-style', 'solid');
  await expect(bib).toHaveCSS('border-bottom-color', darkInk);
  await expect(bib).toHaveCSS('background-color', darkSurface);
  const nightRing = await end.evaluate((button) => getComputedStyle(button, '::before').backgroundImage);
  expect(nightRing).toContain(darkInk);
  expect(nightRing).toContain(darkHoldTrack);
  expect(await paintedToken(page, '--color-disabled')).toBe(darkDisabled);
});
