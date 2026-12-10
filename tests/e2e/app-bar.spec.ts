// @covers src/app/app-bar.tsx
// @covers src/app/layout.tsx
// @covers src/app/globals.css
// @covers src/app/staff-tools.tsx
import { expect, test, type Page } from '@playwright/test';

const ink = 'rgb(11, 11, 12)';
const muted = 'rgb(71, 76, 85)';
const band = 'rgb(31, 79, 216)';
const surface = 'rgb(255, 255, 255)';

function tools(page: Page) {
  return page.getByRole('navigation', { name: 'Tools' });
}

test('each tool tab opens that tool and marks it current @smoke', async ({ page }) => {
  await page.goto('/');
  await expect(tools(page).locator('[aria-current="page"]')).toHaveCount(0);

  const destinations = [
    { name: 'Time', url: /\/time$/ },
    { name: 'Start', url: /\/start$/ },
    { name: 'Review', url: /\/review$/ },
    { name: 'Events', url: /\/admin\/events\/new$/ },
    { name: 'Import', url: /\/admin\/import$/ },
  ];
  for (const tool of destinations) {
    await tools(page).getByRole('link', { name: tool.name }).click();
    await expect(page).toHaveURL(tool.url);
    await expect(tools(page).getByRole('link', { name: tool.name })).toHaveAttribute('aria-current', 'page');
    await expect(tools(page).locator('[aria-current="page"]')).toHaveCount(1);
  }
});

test('a wave review belongs to Review, and other time routes stay on Time @smoke', async ({ page }) => {
  const ownedBy = [
    { path: '/time/pair', current: 'Time' },
    { path: '/time/fixture-wave', current: 'Time' },
    { path: '/time/fixture-wave/review', current: 'Review' },
    { path: '/review/handoff', current: 'Review' },
    { path: '/admin/events/new', current: 'Events' },
  ];
  for (const item of ownedBy) {
    await page.goto(item.path);
    const nav = tools(page);
    await expect(nav.getByRole('link', { name: item.current })).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  }
});

test('Sign in is current only on sign-in, and the mark returns home', async ({ page }) => {
  await page.goto('/start');
  const account = page.getByRole('banner').getByRole('link', { name: 'Sign in' });
  await expect(account).not.toHaveAttribute('aria-current', 'page');
  await account.click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(account).toHaveAttribute('aria-current', 'page');
  await expect(tools(page).locator('[aria-current="page"]')).toHaveCount(0);

  await page.getByRole('banner').getByRole('link', { name: 'Race Results' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Race Results App' })).toBeVisible();
  await expect(account).not.toHaveAttribute('aria-current', 'page');
});

test('after sign-in the bar names the account instead of Sign in @smoke', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated', email: 'official@example.test' },
  })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['review'] }));
  await page.goto('/review');
  const banner = page.getByRole('banner');
  const account = banner.getByRole('link', { name: 'official@example.test' });
  await expect(account).toBeVisible();
  await expect(account).toHaveAttribute('href', '/sign-in');
  await expect(banner.getByRole('link', { name: 'Sign in' })).toHaveCount(0);

  // On a phone the address is hidden behind the drawn person but stays the link's name.
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(account).toBeVisible();
  await expect(account.locator('.app-account-icon')).toBeVisible();
});

test('the skip link moves focus to the page content', async ({ page }) => {
  await page.goto('/sign-in');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  const content = page.locator('#content');
  await expect(content).toBeFocused();
  await expect(content.getByRole('heading', { level: 1, name: 'Staff sign-in' })).toBeVisible();
});

test('the bar carries the club-blue band and the current tab an ink rule', async ({ page }) => {
  await page.goto('/start');
  const bar = page.getByRole('banner');
  await expect(bar).toHaveCSS('background-color', surface);
  await expect(bar).toHaveCSS('border-bottom-width', '4px');
  await expect(bar).toHaveCSS('border-bottom-style', 'solid');
  await expect(bar).toHaveCSS('border-bottom-color', band);
  await expect(page.locator('.app-mark-band')).toHaveCSS('fill', band);

  const current = tools(page).getByRole('link', { name: 'Start' });
  await expect(current).toHaveCSS('color', ink);
  await expect(current).toHaveCSS('box-shadow', `${ink} 0px -4px 0px 0px inset`);
  const other = tools(page).getByRole('link', { name: 'Time' });
  await expect(other).toHaveCSS('color', muted);
  await expect(other).toHaveCSS('box-shadow', 'none');
});

test('tabs and the dark mode switch do not animate', async ({ page }) => {
  await page.goto('/');
  const time = tools(page).getByRole('link', { name: 'Time' });
  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await expect(time).toHaveCSS('transition-duration', '0s');
  await expect(time).toHaveCSS('animation-name', 'none');
  await expect(toggle).toHaveCSS('transition-duration', '0s');
  await expect(toggle).toHaveCSS('animation-name', 'none');
});
