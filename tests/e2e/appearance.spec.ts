// @covers src/app/layout.tsx
// @covers src/app/app-bar.tsx
// @covers src/app/globals.css
// @covers src/app/theme-*.ts*
// @covers src/app/time/**/*.module.css
import { expect, test, type Page } from '@playwright/test';
import { signInWithStaffTabs } from './staff-session-fixture';

const darkBackground = 'rgb(13, 16, 21)';
const darkSurface = 'rgb(22, 26, 33)';
const darkAccent = 'rgb(241, 243, 246)';
const darkOnAccent = 'rgb(13, 16, 21)';

// The app bar lists tools only once it knows who is signed in, so phone tab checks wait for the
// signed-out set (all five tools) before they press Tab or measure the strip.
async function openWithTools(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('link')).toHaveCount(5);
  // The strip centres the current tool from a resize observer, which reports within the next frame.
  await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
}

async function saveDarkPreference(page: Page) {
  await page.addInitScript(() => localStorage.setItem('race-results-theme', 'dark'));
}

test('the night theme is opt-in and follows staff across pages and reloads', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Dark mode' });
  const root = page.locator('html');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(root).toHaveCSS('color-scheme', 'light');

  // The skip link and the tool tabs come first; keep tabbing until the switch has focus.
  for (let step = 0; step < 12 && !(await toggle.evaluate((node) => node === document.activeElement)); step += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveCSS('outline-width', '3px');
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/admin/events/new');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(page.getByRole('heading', { name: 'Create an event' })).toBeVisible();
  expect(await root.evaluate((element) => element.scrollWidth)).toBe(320);

  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(root).toHaveCSS('color-scheme', 'light');
});

test('the app bar is the one banner, holding the tools and the theme switch', async ({ page }) => {
  await page.goto('/');
  const banner = page.getByRole('banner');
  await expect(banner).toHaveCount(1);
  await expect(banner.getByRole('navigation', { name: 'Tools' }).getByRole('link')).toHaveText(['Events']);
  await expect(banner.getByRole('button', { name: 'Dark mode' })).toBeVisible();
  // Page content adds no header of its own on the home page.
  await expect(page.locator('main header')).toHaveCount(0);
});

test('dark mode works for the current page when local storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage is blocked', 'SecurityError'); },
    });
  });
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
});

test('a saved dark preference is applied before the app scripts run @smoke', async ({ page }) => {
  await saveDarkPreference(page);
  // Block the app bundles so only the inline restore script in the page head can set the theme.
  await page.route('**/_next/static/**/*.js', (route) => route.abort());
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('html')).toHaveCSS('background-color', darkBackground);
});

test('turning dark mode on saves it under the theme key and repaints the page', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveCSS('background-color', darkBackground);
  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveCSS('background-color', darkBackground);
  expect(await page.evaluate(() => localStorage.getItem('race-results-theme'))).toBe('dark');
  await page.getByRole('button', { name: 'Dark mode' }).click();
  expect(await page.evaluate(() => localStorage.getItem('race-results-theme'))).toBe('light');
});

test('the timing console uses dark colours for the bib field and accent buttons', async ({ page }) => {
  await saveDarkPreference(page);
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

  await page.goto('/time');
  await page.getByRole('link', { name: 'Fixture Criterium · Junior wave' }).click();
  const capture = page.getByRole('region', { name: 'Record a crossing' });
  const bib = capture.getByRole('textbox', { name: 'Bib number' });
  await expect(bib).toHaveCSS('background-color', darkSurface);
  // The theme toggle must not add a second header above the pinned wave status.
  const headers = page.locator('main header');
  await expect(headers).toHaveCount(1);
  await expect(headers.getByRole('heading', { name: 'Junior wave' })).toBeVisible();
  await expect(headers.getByRole('button', { name: 'Dark mode' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Unknown rider' }).click();
  const sprint = page.getByRole('button', { name: /as unresolved sprint$/ }).first();
  await expect(sprint).toHaveCSS('background-color', darkAccent);
  await expect(sprint).toHaveCSS('color', darkOnAccent);
});

test('on a phone the app bar is one row, and the keyboard visits it in reading order', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await openWithTools(page, '/review');
  const visited: { name: string; top: number; clearOfFade: boolean }[] = [];
  for (let step = 0; step < 9; step += 1) {
    await page.keyboard.press('Tab');
    visited.push(await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      const name = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();
      const box = element.getBoundingClientRect();
      // A focused tab must sit fully inside the strip and clear of its 1.5rem edge fade.
      const strip = element.closest('.app-tabs')?.getBoundingClientRect();
      const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
      const clearOfFade = !strip || (box.left >= strip.left - 0.5 && box.right <= strip.right - fade + 0.5);
      return { name, top: Math.round(box.top), clearOfFade };
    }));
  }
  expect(visited.filter((item) => !item.clearOfFade).map((item) => item.name)).toEqual([]);
  expect(visited.map((item) => item.name)).toEqual([
    'Skip to content', 'Race Results', 'Time', 'Start', 'Review', 'Events', 'Import', 'Account', 'Dark mode',
  ]);
  // Everything after the skip link sits in the bar's single row.
  const rowTops = new Set(visited.slice(1).map((item) => item.top));
  expect(Math.max(...rowTops) - Math.min(...rowTops)).toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('on a phone the last tab scrolls fully clear of the edge fade', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await openWithTools(page, '/review');
  const tabs = page.getByRole('navigation', { name: 'Tools' });
  // Scroll and measure in one step: the strip re-centres the current tool when the tools first
  // render, which could otherwise undo the scroll between two separate calls.
  const clear = await tabs.evaluate((nav) => {
    nav.scrollLeft = nav.scrollWidth;
    const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
    const last = nav.querySelector('li:last-child a')!.getBoundingClientRect();
    return nav.getBoundingClientRect().right - fade - last.right;
  });
  expect(clear).toBeGreaterThanOrEqual(0);
});

test('on a phone a scrolled tab strip fades at its left edge too, and keyboard focus clears it @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await openWithTools(page, '/review');
  const tabs = page.getByRole('navigation', { name: 'Tools' });
  // Centring Review scrolls the strip, so a tab cut by the left edge fades instead of ending hard.
  await expect(tabs).toHaveAttribute('data-scrolled', '');
  expect(await tabs.evaluate((nav) => getComputedStyle(nav).maskImage)).toMatch(/^linear-gradient\(to right, (rgba\(0, 0, 0, 0\)|transparent)/);
  await tabs.evaluate((nav) => { nav.scrollLeft = 0; });
  await expect(tabs).not.toHaveAttribute('data-scrolled');
  await tabs.evaluate((nav) => { nav.scrollLeft = nav.scrollWidth; });
  await expect(tabs).toHaveAttribute('data-scrolled', '');
  // Tabbing back to the first tool brings it clear of the left fade.
  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const time = tabs.getByRole('link', { name: 'Time' });
  await expect(time).toBeFocused();
  await expect.poll(() => time.evaluate((link) => {
    const nav = link.closest('nav')!;
    const fade = nav.scrollLeft > 0 ? parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5 : 0;
    return link.getBoundingClientRect().left >= nav.getBoundingClientRect().left + fade;
  })).toBe(true);

  // A tab that is on screen but inside the left fade still has to move. The old rule only
  // scrolled a tab that had crossed the edge, so this inset is the new clearance.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(tabs.getByRole('link', { name: 'Events' })).toBeFocused();
  await tabs.evaluate((nav) => {
    const link = [...nav.querySelectorAll('a')].find((anchor) => anchor.textContent === 'Review')!;
    const strip = nav.getBoundingClientRect();
    const tab = link.getBoundingClientRect();
    nav.scrollLeft += tab.left - strip.left - 4;
  });
  await expect.poll(() => tabs.evaluate((nav) => {
    const link = [...nav.querySelectorAll('a')].find((anchor) => anchor.textContent === 'Review')!;
    const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
    const strip = nav.getBoundingClientRect();
    const tab = link.getBoundingClientRect();
    return nav.scrollLeft > fade && tab.left >= strip.left && tab.left < strip.left + fade;
  })).toBe(true);
  await page.keyboard.press('Shift+Tab');
  const review = tabs.getByRole('link', { name: 'Review' });
  await expect(review).toBeFocused();
  await expect.poll(() => review.evaluate((link) => {
    const nav = link.closest('nav')!;
    const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
    const strip = nav.getBoundingClientRect();
    const tab = link.getBoundingClientRect();
    return nav.scrollLeft > 0 && tab.left >= strip.left + fade - 0.5;
  })).toBe(true);
});

test('on a phone the current tool is in view and its focus outline is not clipped', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await openWithTools(page, '/admin/import');
  // Centring the tab scrolls only the strip, never the page.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const tabs = page.getByRole('navigation', { name: 'Tools' });
  const current = tabs.getByRole('link', { name: 'Import' });
  await expect(current).toHaveAttribute('aria-current', 'page');
  // Fully inside the tab strip, clear of the 1.5rem edge fade.
  await expect.poll(() => current.evaluate((link) => {
    const strip = link.closest('nav')!.getBoundingClientRect();
    const tab = link.getBoundingClientRect();
    const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
    return tab.left >= strip.left && tab.right <= strip.right - fade;
  })).toBe(true);
  await current.focus();
  await expect(current).toHaveCSS('outline-offset', '-3px');
});

test('narrowing an open page brings the current tool back into view', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 1280, height: 640 });
  await openWithTools(page, '/admin/import');
  await page.setViewportSize({ width: 320, height: 640 });
  const current = page.getByRole('navigation', { name: 'Tools' }).getByRole('link', { name: 'Import' });
  await expect.poll(() => current.evaluate((link) => {
    const strip = link.closest('nav')!.getBoundingClientRect();
    const tab = link.getBoundingClientRect();
    const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
    return tab.left >= strip.left && tab.right <= strip.right - fade;
  })).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('narrowing the page keeps a focused tab in view', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 1280, height: 640 });
  await openWithTools(page, '/admin/import');
  const time = page.getByRole('navigation', { name: 'Tools' }).getByRole('link', { name: 'Time' });
  await time.focus();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(time).toBeFocused();
  await expect.poll(() => time.evaluate((link) => {
    const strip = link.closest('nav')!.getBoundingClientRect();
    const tab = link.getBoundingClientRect();
    const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
    return tab.left >= strip.left - 0.5 && tab.right <= strip.right - fade + 0.5;
  })).toBe(true);
});

test('pressing a partly hidden phone tab does not slide it away before release', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await openWithTools(page, '/time');
  const strip = page.getByRole('navigation', { name: 'Tools' });
  const importTab = strip.getByRole('link', { name: 'Import' });
  await expect(importTab).toBeVisible();
  // Let the font and the tab strip's resize observer finish before positioning the pointer.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  // Scroll so only the first 20 px of Import show at the strip's right edge.
  const point = await strip.evaluate((nav) => {
    const link = [...nav.querySelectorAll('a')].find((a) => a.textContent === 'Import')!;
    const stripBox = nav.getBoundingClientRect();
    nav.scrollLeft += link.getBoundingClientRect().left - (stripBox.right - 20);
    const tab = link.getBoundingClientRect();
    return { x: tab.left + 6, y: tab.top + tab.height / 2 };
  });
  const pressed = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.textContent, point);
  expect(pressed).toBe('Import');
  const before = await strip.evaluate((nav) => nav.scrollLeft);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  expect(await strip.evaluate((nav) => nav.scrollLeft)).toBe(before);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/admin\/import$/);
});
