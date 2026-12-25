// @covers src/app/app-bar.tsx
// @covers src/app/layout.tsx
// @covers src/app/globals.css
// @covers src/app/staff-tools.tsx
import { expect, test, type Page } from '@playwright/test';
import { signInWithStaffTabs } from './staff-session-fixture';

const ink = 'rgb(11, 11, 12)';
const muted = 'rgb(71, 76, 85)';
const band = 'rgb(31, 79, 216)';
const surface = 'rgb(255, 255, 255)';

function tools(page: Page) {
  return page.getByRole('navigation', { name: 'Tools' });
}

function rememberSession(page: Page, email: string | null) {
  const user: { id: string; aud: string; email?: string } = { id: 'fixture-official', aud: 'authenticated' };
  if (email) user.email = email;
  return page.addInitScript((stored) => localStorage.setItem('sb-127-auth-token', stored), JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user,
  }));
}

test('each tool tab opens that tool and marks it current @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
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
  await signInWithStaffTabs(page);
  const ownedBy = [
    { path: '/time/pair', current: 'Time' },
    { path: '/time/fixture-wave', current: 'Time' },
    { path: '/time/fixture-wave/review', current: 'Review' },
    { path: '/official/fixture-wave/signoff', current: 'Review' },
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
  await rememberSession(page, 'official@example.test');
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

test('the bar names the account while staff tools are still loading', async ({ page }) => {
  await rememberSession(page, 'official@example.test');
  let toolsRequested = false;
  let releaseTools = () => {};
  const toolsHeld = new Promise<void>((resolve) => {
    releaseTools = resolve;
  });
  await page.route('**/rest/v1/rpc/list_my_staff_tools', async (route) => {
    toolsRequested = true;
    await toolsHeld;
    await route.fulfill({ json: ['review'] });
  });
  await page.goto('/');
  const banner = page.getByRole('banner');
  const account = banner.getByRole('link', { name: 'official@example.test' });
  await expect(account).toBeVisible();
  await expect(account).toHaveAttribute('href', '/sign-in');
  await expect(account).not.toHaveAttribute('aria-current', 'page');
  await expect.poll(() => toolsRequested).toBe(true);
  await expect(tools(page).getByRole('link')).toHaveCount(0);
  await expect(banner.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  await expect(banner.getByRole('link', { name: 'Account' })).toHaveCount(0);

  releaseTools();
  await expect(tools(page).getByRole('link')).toHaveText(['Review']);
  await expect(account).toBeVisible();
  await expect(account).not.toHaveAttribute('aria-current', 'page');
  await expect(banner.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
});

test('a signed-in account with no address is named Account', async ({ page }) => {
  await rememberSession(page, null);
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['review'] }));
  await page.goto('/review');
  // Ready tools prove the session is in, so Account is the missing-address fallback, not the loading label.
  await expect(tools(page).getByRole('link')).toHaveText(['Review']);
  const account = page.getByRole('banner').getByRole('link', { name: 'Account' });
  await expect(account).toBeVisible();
  await expect(account).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toHaveCount(0);
});

test('the bar keeps the account address when staff tools fail to load', async ({ page }) => {
  await rememberSession(page, 'official@example.test');
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({
    status: 403,
    json: { message: 'Not allowed' },
  }));
  await page.goto('/sign-in');
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  const account = page.getByRole('banner').getByRole('link', { name: 'official@example.test' });
  await expect(account).toBeVisible();
  await expect(account).toHaveAttribute('href', '/sign-in');
  await expect(account).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  await expect(tools(page).getByRole('link')).toHaveCount(0);
});

test('a long account address is cut with an ellipsis so the theme switch stays on the bar', async ({ page }) => {
  const address = 'timer.with.a.very.long.address@north-berkeley-cycling-club.example.test';
  await rememberSession(page, address);
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['review'] }));
  // Wide enough that the words stay visible, narrow enough that an uncut address would overflow.
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto('/');
  const banner = page.getByRole('banner');
  const account = banner.getByRole('link', { name: address });
  await expect(account).toBeVisible();
  const label = account.locator('.app-account-label');
  await expect(label).toHaveText(address);
  await expect(label).toHaveCSS('max-width', '256px');
  await expect(label).toHaveCSS('overflow-x', 'hidden');
  await expect(label).toHaveCSS('overflow-y', 'hidden');
  await expect(label).toHaveCSS('text-overflow', 'ellipsis');
  await expect(label).toHaveCSS('white-space', 'nowrap');
  const clipped = await label.evaluate((node) => ({ client: node.clientWidth, scroll: node.scrollWidth }));
  expect(clipped.client).toBeLessThanOrEqual(256);
  expect(clipped.scroll).toBeGreaterThan(clipped.client);

  const theme = banner.getByRole('button', { name: 'Dark mode' });
  await expect(theme).toBeVisible();
  const placed = await theme.evaluate((node) => {
    const bar = document.querySelector('.app-bar')!.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return box.right <= bar.right + 0.5 && box.left >= bar.left - 0.5 && box.top >= bar.top - 0.5 && box.bottom <= bar.bottom + 0.5;
  });
  expect(placed).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(800);

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(account).toBeVisible();
  await expect(account.locator('.app-account-icon')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const themeBox = await theme.boundingBox();
  expect(themeBox).not.toBeNull();
  expect(themeBox!.x + themeBox!.width).toBeLessThanOrEqual(320);
});

test('on a 320 px phone, signed out, the bar shows the words Sign in with no person icon @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/start');
  const banner = page.getByRole('banner');
  const account = banner.getByRole('link', { name: 'Sign in' });
  await expect(account).toBeVisible();
  await expect(account.locator('svg')).toHaveCount(0);
  const label = account.getByText('Sign in', { exact: true });
  await expect(label).toBeVisible();
  const labelBox = await label.boundingBox();
  expect(labelBox).not.toBeNull();
  expect(labelBox!.width).toBeGreaterThan(20);
  expect(labelBox!.height).toBeGreaterThan(10);

  const linkBox = await account.boundingBox();
  expect(linkBox).not.toBeNull();
  expect(linkBox!.width).toBeGreaterThanOrEqual(44);
  expect(linkBox!.height).toBeGreaterThanOrEqual(44);

  const themeBox = await banner.getByRole('button', { name: 'Dark mode' }).boundingBox();
  expect(themeBox).not.toBeNull();
  expect(themeBox!.x + themeBox!.width).toBeLessThanOrEqual(320);
  expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(themeBox!.x + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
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
  await signInWithStaffTabs(page);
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
  await signInWithStaffTabs(page);
  await page.goto('/');
  const time = tools(page).getByRole('link', { name: 'Time' });
  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await expect(time).toHaveCSS('transition-duration', '0s');
  await expect(time).toHaveCSS('animation-name', 'none');
  await expect(toggle).toHaveCSS('transition-duration', '0s');
  await expect(toggle).toHaveCSS('animation-name', 'none');
});

test('signed-out visitors must sign in to use staff tools @smoke', async ({ page }) => {
  await page.goto('/');
  await expect(tools(page).getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
  await expect(tools(page).getByRole('link')).toHaveText(['Events']);

  for (const path of ['/time', '/start', '/review', '/admin/import']) {
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/sign-in');
    await expect(tools(page).getByRole('link')).toHaveText(['Events']);
  }
  await expect(page.getByLabel('Registration CSV')).toHaveCount(0);
});

test('a signed-in account sees only the tools it was granted, in bar order', async ({ page }) => {
  await rememberSession(page, 'official@example.test');
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) => route.fulfill({ json: ['import', 'time'] }));
  await page.goto('/');
  await expect(tools(page).getByRole('link')).toHaveText(['Time', 'Import']);
  await expect(tools(page).getByRole('link', { name: 'Start' })).toHaveCount(0);
  await expect(tools(page).getByRole('link', { name: 'Review' })).toHaveCount(0);
});

test('a signed-in account shows no tool tabs while its tools load or when they cannot be read', async ({ page }) => {
  await rememberSession(page, 'official@example.test');
  let requested = false;
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route('**/rest/v1/rpc/list_my_staff_tools', async (route) => {
    requested = true;
    await held;
    await route.fulfill({ status: 403, json: { message: 'denied' } });
  });
  await page.goto('/sign-in');
  await expect.poll(() => requested).toBe(true);
  await expect(page.getByRole('banner').getByText('official@example.test')).toBeVisible();
  await expect(tools(page).getByRole('link')).toHaveCount(0);
  answer();
  await expect(page.getByRole('button', { name: 'Retry loading tools' })).toBeVisible();
  await expect(tools(page).getByRole('link')).toHaveCount(0);
});

test('signed-in staff keep their tools when opening the event directory', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.goto('/events');
  const nav = tools(page);
  await expect(nav.getByRole('link')).toHaveText(['Events', 'Time', 'Start', 'Review', 'Event setup', 'Import']);
  await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Event setup' })).toHaveAttribute('href', '/admin/events/new');
});

test('an event page marks the public Events tab current and keeps staff tools @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.goto('/e/00000000-0000-4000-8000-000000000000');
  const nav = tools(page);
  await expect(nav.getByRole('link')).toHaveText(['Events', 'Time', 'Start', 'Review', 'Event setup', 'Import']);
  await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('href', '/events');
  await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
});

test('a series standings page marks the public Events tab current and keeps staff tools @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.goto('/series/00000000-0000-4000-8000-000000000000/standings');
  const nav = tools(page);
  await expect(nav.getByRole('link')).toHaveText(['Events', 'Time', 'Start', 'Review', 'Event setup', 'Import']);
  await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('href', '/events');
  await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Event setup' })).toHaveAttribute('href', '/admin/events/new');
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
});

test('a signed-out visitor on series standings sees Events as the current tab', async ({ page }) => {
  await page.goto('/series/00000000-0000-4000-8000-000000000000/standings');
  const nav = tools(page);
  await expect(nav.getByRole('link')).toHaveText(['Events']);
  await expect(nav.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
  await expect(nav.getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page');
});

test('signed-out visitors on the event directory see Events as the current tab', async ({ page }) => {
  await page.goto('/events');
  const nav = tools(page);
  await expect(nav.getByRole('link')).toHaveText(['Events']);
  await expect(nav.getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page');
});

test('signed-in staff on a staff page get no public Events tab and keep the Events setup label', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.goto('/time');
  const nav = tools(page);
  await expect(nav.getByRole('link')).toHaveText(['Time', 'Start', 'Review', 'Events', 'Import']);
  await expect(nav.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/admin/events/new');
  await expect(nav.getByRole('link', { name: 'Event setup' })).toHaveCount(0);
});
