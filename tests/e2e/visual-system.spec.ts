// @covers src/app/globals.css
// @covers src/app/layout.tsx
// @covers src/app/fonts/**
// @covers src/app/page.tsx
// @covers src/app/theme-toggle.tsx
import { expect, test, type Page } from '@playwright/test';

const ink = 'rgb(11, 11, 12)';
const surface = 'rgb(255, 255, 255)';
const band = 'rgb(31, 79, 216)';
const link = 'rgb(27, 71, 201)';
const darkInk = 'rgb(241, 243, 246)';
const darkSurface = 'rgb(22, 26, 33)';
const darkBand = 'rgb(61, 106, 240)';
const darkLink = 'rgb(157, 183, 255)';
const darkDone = 'rgb(143, 224, 180)';
const darkDoneWash = 'rgb(25, 53, 40)';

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
    const faces: { family: string; weight: string; src: string }[] = [];
    for (const sheet of document.styleSheets) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of rules) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        faces.push({
          family: rule.style.getPropertyValue('font-family').replaceAll('"', '').replaceAll("'", ''),
          weight: rule.style.getPropertyValue('font-weight'),
          src: rule.style.getPropertyValue('src'),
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

test('the home page is set in the local Archivo face, with an ink title and a club-blue link @smoke', async ({ page }) => {
  const fonts = trackFonts(page);
  const fontFile = page.waitForResponse((response) => (
    response.url().includes('.woff2') && response.url().toLowerCase().includes('archivo')
  ));
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const served = await fontFile;
  expect(served.status()).toBe(200);
  expect(new URL(served.url()).hostname).toBe('127.0.0.1');
  // The face is committed with the app. A Google or other third-party font request would mean the build reached out.
  expect(fonts.foreign).toEqual([]);
  expect(fonts.local.some((url) => url.toLowerCase().includes('archivo') && url.includes('.woff2'))).toBe(true);

  const faces = await fontFaces(page);
  const archivo = faces.find((face) => face.weight.replaceAll(' ', '') === '100900' && face.src.includes('.woff2'));
  expect(archivo).toBeDefined();
  expect(archivo?.src.toLowerCase()).toContain('archivo');
  expect(archivo?.src).not.toMatch(/fonts\.g(static|oogleapis)\.com/i);
  expect(archivo?.src).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/);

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
  expect(rootFamily.body).toContain('Segoe UI');
  expect(rootFamily.title).toBe(rootFamily.body);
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

  const signIn = page.getByRole('link', { name: 'Staff sign-in' });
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

  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await expect(toggle).toHaveCSS('color', ink);
  await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(toggle).toHaveCSS('border-top-color', ink);
  await expect(toggle).toHaveCSS('border-top-width', '1px');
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

  const signIn = page.getByRole('link', { name: 'Staff sign-in' });
  await expect(signIn).toHaveCSS('color', darkLink);
  await expect(toggle).toHaveCSS('color', darkInk);
  await expect(toggle).toHaveCSS('border-top-color', darkInk);
  await expect(toggle).toHaveCSS('background-color', darkDoneWash);

  const night = await bibPaint(page);
  expect(night.background).toBe(darkSurface);
  expect(night.color).toBe(darkInk);
  expect(night.borderTopWidth).toBe('5px');
  expect(night.borderTopColor).toBe(darkBand);
  expect(night.borderRightWidth).toBe('2px');
  expect(night.borderRightColor).toBe(darkInk);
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
