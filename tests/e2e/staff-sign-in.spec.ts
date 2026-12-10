// @covers src/app/sign-in/**
// @covers src/client/supabase.ts
// @covers src/client/staff-session.ts
// @covers src/app/page.tsx
// @covers src/app/globals.css
// @covers src/app/app-bar.tsx
// @covers src/app/staff-tools.tsx
// Staff sign-in with an email one-time code, against a fake Supabase Auth server
// (playwright.config.ts points the app at it).
import { expect, test, type Page, type Route } from '@playwright/test';

const auth = 'http://127.0.0.1:54399/auth/v1';
const email = 'fixture.timer@example.test';

const userId = '00000000-0000-4000-8000-000000000001';

// An unsigned JWT is enough: the browser client only reads its expiry.
function accessToken() {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: userId, exp, role: 'authenticated', jti: crypto.randomUUID() })}.fixture`;
}

function user() {
  return { id: userId, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
}

function session() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: accessToken(), token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
    refresh_token: 'fixture-refresh-token', user: user(),
  };
}

// Saving a verified session asks the Auth server who the token belongs to.
async function answerUser(route: Route) {
  if (!new URL(route.request().url()).pathname.endsWith('/auth/v1/user')) return false;
  await route.fulfill({ json: user() });
  return true;
}

async function fakeAuth(page: Page, options: { otp?: number; verify?: number; logoutOffline?: boolean; verifyOffline?: boolean; verifyJson?: unknown } = {}) {
  const { otp = 200, verify = 200, logoutOffline = false, verifyOffline = false } = options;
  const requests: { path: string; body: unknown }[] = [];
  await page.route(`${auth}/**`, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: url.pathname, body: route.request().postDataJSON() });
    if (await answerUser(route)) return;
    if (url.pathname.endsWith('/otp')) {
      await route.fulfill(otp === 200
        ? { json: {} }
        : { status: otp, json: { code: 'otp_disabled', msg: 'Signups not allowed for otp' } });
    } else if (url.pathname.endsWith('/verify')) {
      if (verifyOffline) await route.abort('internetdisconnected');
      else await route.fulfill(verify === 200
        ? { json: 'verifyJson' in options ? options.verifyJson : session() }
        : { status: verify, json: { code: 'otp_expired', msg: 'Token has expired or is invalid' } });
    } else if (url.pathname.endsWith('/logout')) {
      if (logoutOffline) await route.abort('internetdisconnected');
      else await route.fulfill({ status: 204 });
    } else {
      await route.fulfill({ status: 404, json: {} });
    }
  });
  return requests;
}

test('a timer signs in with an emailed code and signs out @smoke', async ({ page }) => {
  const requests = await fakeAuth(page);
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Staff sign-in' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();

  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('status')).toHaveText(`We sent a 6-digit code to ${email}.`);
  await expect(page.getByLabel('6-digit code')).toBeFocused();
  expect(requests[0]).toMatchObject({ path: '/auth/v1/otp', body: { email, create_user: false } });

  await page.getByLabel('6-digit code').fill('123456');
  await page.keyboard.press('Enter');
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: email })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  expect(requests.find(({ path }) => path === '/auth/v1/verify')).toMatchObject({ body: { email, token: '123456', type: 'email' } });

  await page.reload();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: email })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toHaveText('You’re signed out.');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: email })).toHaveCount(0);
});

test('an email that is not staff gets a plain error and stays on the email step', async ({ page }) => {
  await fakeAuth(page, { otp: 422 });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('someone@example.test');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('status')).toContainText('Error:');
  await expect(page.getByRole('status')).toContainText('ask the race organizer to add you as staff');
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('a wrong or expired code says so and offers a new code', async ({ page }) => {
  const requests = await fakeAuth(page, { verify: 403 });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('status')).toContainText('That code didn’t work');

  await page.getByRole('button', { name: 'Send a new code' }).click();
  await expect(page.getByRole('status')).toHaveText(`We sent a 6-digit code to ${email}.`);
  expect(requests.filter(({ path }) => path === '/auth/v1/otp')).toHaveLength(2);

  await page.getByRole('button', { name: 'Use a different email' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('status')).not.toContainText('That code didn’t work');
});

test('the sign-in screen fits a 320 px phone with large enough targets, even with a long email', async ({ page }) => {
  await fakeAuth(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('fixture.timer.with.a.very.long.unbroken.address.name@timing-volunteers.example.test');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  for (const control of await page.getByRole('main').locator('button, input').all()) {
    const box = await control.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test('sign-out clears this device even when the server cannot be reached', async ({ page }) => {
  const requests = await fakeAuth(page, { logoutOffline: true });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toHaveText('You’re signed out.');
  expect(requests.some(({ path }) => path === '/auth/v1/logout')).toBe(true);
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('auth-token')))).toEqual([]);
});

test('signing out in another tab clears the signed-in view here', async ({ page, context }) => {
  await fakeAuth(page);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('a code request that finishes after another tab signs in keeps the signed-in view', async ({ page, context }) => {
  const heldOtp: (() => void)[] = [];
  await page.route(`${auth}/otp`, async (route) => {
    await new Promise<void>((resolve) => heldOtp.push(resolve));
    await route.fulfill({ json: {} });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();

  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Send code' }).click();
  await other.getByLabel('6-digit code').fill('123456');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  // The stalled code request must not block signing out here.
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled();

  await expect.poll(() => heldOtp.length).toBe(1);
  heldOtp.shift()!();
  // The form reports busy until this tab's own code request has finished.
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByLabel('6-digit code')).toHaveCount(0);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('the homepage shows a Sign in label on a 320 px phone @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.getByRole('main').locator('a[href="/sign-in"]')).toHaveCount(0);
  const signIn = page.getByRole('banner').getByRole('link', { name: 'Sign in' });
  await expect(signIn.getByText('Sign in', { exact: true })).toHaveCSS('clip-path', 'none');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await signIn.click();
  await expect(page).toHaveTitle('Staff sign-in · Race Results App');
  await expect(page.getByRole('heading', { level: 1, name: 'Staff sign-in' })).toBeVisible();
  await expect(page.getByText('For starters, timers and officials. We email you a 6‑digit code. There is no password.')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('a code that is not 6 digits is not checked', async ({ page }) => {
  const requests = await fakeAuth(page);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText(`Sent to ${email}. Codes expire after a short time.`)).toBeVisible();
  await page.getByLabel('6-digit code').fill('12345');
  expect(await page.getByLabel('6-digit code').evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  expect(requests.some(({ path }) => path === '/auth/v1/verify')).toBe(false);
});

test('a verify response with no session does not sign in', async ({ page }) => {
  await fakeAuth(page, { verifyJson: {} });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('status')).toContainText('That code didn’t work');
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await expect(page.getByText(`Signed in as ${email}`)).toHaveCount(0);
});

test('an expired session on this device returns to the email step', async ({ page }) => {
  const stored = session();
  stored.expires_at = Math.floor(Date.now() / 1000) - 120;
  stored.expires_in = 0;
  const storageKey = `sb-${new URL(auth).hostname.split('.')[0]}-auth-token`;
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [storageKey, JSON.stringify(stored)] as const);
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/token')) {
      await route.fulfill({ status: 400, json: { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } });
      return;
    }
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/sign-in');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByText('Signed in as', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('auth-token')))).toEqual([]);
});

test('a code request that cannot reach the server says to check the connection', async ({ page }) => {
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    if (new URL(route.request().url()).pathname.endsWith('/otp')) await route.abort('internetdisconnected');
    else await route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('status')).toContainText('couldn’t reach the sign-in service');
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('the buttons show they are working while a request is in flight', async ({ page }) => {
  // Each held request waits here; release() lets the oldest one answer once it has arrived.
  const held: (() => void)[] = [];
  const release = async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    held.shift()!();
  };
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/otp') || url.pathname.endsWith('/verify')) {
      await new Promise<void>((resolve) => held.push(resolve));
      await route.fulfill(url.pathname.endsWith('/verify') ? { json: session() } : { json: {} });
      return;
    }
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  await release();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send a new code' })).toBeDisabled();
  await release();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
});

test('a rate-limited code request says to wait, not to ask the organizer', async ({ page }) => {
  await fakeAuth(page, { otp: 429 });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('status')).toContainText('Too many attempts');
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('a session in a link URL does not replace the signed-in account', async ({ page }) => {
  const requests = await fakeAuth(page);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  const storedSession = () => page.evaluate(() =>
    Object.entries(localStorage).find(([key]) => key.includes('auth-token'))?.[1]);
  const sessionBefore = await storedSession();
  const before = requests.length;
  await page.goto('about:blank');
  await page.goto(`/sign-in#access_token=${accessToken()}&refresh_token=other-refresh&expires_in=3600&token_type=bearer&type=magiclink`);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  expect(requests.slice(before).map(({ path }) => path)).not.toContain('/auth/v1/user');
  expect(await storedSession()).toBe(sessionBefore);
});

test('a code check that cannot reach the server says to check the connection', async ({ page }) => {
  await fakeAuth(page, { verifyOffline: true });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('status')).toContainText('couldn’t reach the sign-in service');
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await expect(page.getByText(`Signed in as ${email}`)).toHaveCount(0);
});

test('a rate-limited code check says to wait, not that the code failed', async ({ page }) => {
  await fakeAuth(page, { verify: 429 });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('status')).toContainText('Too many attempts');
  await expect(page.getByRole('status')).not.toContainText('That code didn’t work');
  await expect(page.getByLabel('6-digit code')).toBeVisible();
});

test('a code check that finishes after another tab signs out leaves the device signed out', async ({ page, context }) => {
  const heldVerify: (() => void)[] = [];
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/otp')) {
      await route.fulfill({ json: {} });
      return;
    }
    if (url.pathname.endsWith('/verify')) {
      await new Promise<void>((resolve) => heldVerify.push(resolve));
      await route.fulfill({ json: session() });
      return;
    }
    if (url.pathname.endsWith('/logout')) {
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();

  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Send code' }).click();
  await other.getByLabel('6-digit code').fill('123456');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();

  await expect.poll(() => heldVerify.length).toBe(1);
  heldVerify.shift()!();
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  await other.reload();
  await expect(other.getByLabel('Email')).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('auth-token')))).toEqual([]);
});

test('a failed code check stays quiet when another tab has already signed in', async ({ page, context }) => {
  const heldVerify: (() => void)[] = [];
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/otp')) {
      await route.fulfill({ json: {} });
      return;
    }
    if (url.pathname.endsWith('/verify')) {
      await new Promise<void>((resolve) => heldVerify.push(resolve));
      await route.fulfill({ status: 403, json: { code: 'otp_expired', msg: 'Token has expired or is invalid' } });
      return;
    }
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();

  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Send code' }).click();
  await other.getByLabel('6-digit code').fill('123456');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  await expect.poll(() => heldVerify.length).toBe(1);
  heldVerify.shift()!();
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByRole('status')).not.toContainText('That code didn’t work');
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expect(page.getByLabel('6-digit code')).toHaveCount(0);
});

test('sign-out finishes while a code request is still in flight', async ({ page, context }) => {
  const heldOtp: (() => void)[] = [];
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/otp')) {
      await new Promise<void>((resolve) => heldOtp.push(resolve));
      await route.fulfill({ json: {} });
      return;
    }
    if (url.pathname.endsWith('/logout')) {
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled();

  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Send code' }).click();
  await other.getByLabel('6-digit code').fill('123456');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toHaveText('You’re signed out.');
  await expect(page.getByLabel('Email')).toBeVisible();

  await expect.poll(() => heldOtp.length).toBe(1);
  heldOtp.shift()!();
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText(`We sent a 6-digit code to ${email}.`);
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await expect(page.getByText(`Signed in as ${email}`)).toHaveCount(0);
});

test('signing out while this tab\'s code check is still running keeps the device signed out', async ({ page, context }) => {
  const heldVerify: (() => void)[] = [];
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/verify')) {
      await new Promise<void>((resolve) => heldVerify.push(resolve));
      await route.fulfill({ json: session() });
    } else if (path.endsWith('/logout')) {
      await route.fulfill({ status: 204 });
    } else {
      await route.fulfill({ json: {} });
    }
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => heldVerify.length).toBe(1);

  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Send code' }).click();
  await other.getByLabel('6-digit code').fill('123456');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toHaveText('You’re signed out.');
  heldVerify.shift()!();
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('auth-token')))).toEqual([]);
});

test('a stale code check never replaces the timer who signed in after a sign-out', async ({ page, context }) => {
  const heldVerify: (() => void)[] = [];
  await page.route(`${auth}/**`, async (route) => {
    if (await answerUser(route)) return;
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/verify')) {
      await new Promise<void>((resolve) => heldVerify.push(resolve));
      await route.fulfill({ json: session() });
    } else {
      await route.fulfill(path.endsWith('/logout') ? { status: 204 } : { json: {} });
    }
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => heldVerify.length).toBe(1);

  // Another tab signs in and out, then a second timer signs in there.
  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  for (const _ of [1, 2]) {
    await other.getByLabel('Email').fill(email);
    await other.getByRole('button', { name: 'Send code' }).click();
    await other.getByLabel('6-digit code').fill('123456');
    await other.getByRole('button', { name: 'Sign in' }).click();
    await expect(other.getByText(`Signed in as ${email}`)).toBeVisible();
    if (_ === 1) {
      await other.getByRole('button', { name: 'Sign out' }).click();
      await expect(other.getByRole('status')).toHaveText('You’re signed out.');
    }
  }
  const secondSession = await other.evaluate(() =>
    Object.entries(localStorage).find(([key]) => key.includes('auth-token'))?.[1]);

  heldVerify.shift()!();
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  await other.reload();
  await expect(other.getByText(`Signed in as ${email}`)).toBeVisible();
  expect(await other.evaluate(() =>
    Object.entries(localStorage).find(([key]) => key.includes('auth-token'))?.[1])).toBe(secondSession);
});

test('a real sign-out during a stalled session save leaves the device signed out', async ({ page, context }) => {
  const heldVerify: (() => void)[] = [];
  const heldUser: (() => void)[] = [];
  await page.route(`${auth}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/verify')) {
      await new Promise<void>((resolve) => heldVerify.push(resolve));
      await route.fulfill({ json: session() });
    } else if (path.endsWith('/user')) {
      await new Promise<void>((resolve) => heldUser.push(resolve));
      await route.fulfill({ json: user() });
    } else {
      await route.fulfill(path.endsWith('/logout') ? { status: 204 } : { json: {} });
    }
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => heldVerify.length).toBe(1);

  // Another timer signs in while this tab's code check is still running.
  const other = await context.newPage();
  await fakeAuth(other);
  await other.goto('/sign-in');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Send code' }).click();
  await other.getByLabel('6-digit code').fill('123456');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByText(`Signed in as ${email}`)).toBeVisible();

  // This tab's check finishes and its save stalls on the user lookup; the other tab signs out,
  // taking the lock from the stalled save.
  heldVerify.shift()!();
  await expect.poll(() => heldUser.length).toBe(1);
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.getByRole('status')).toHaveText('You’re signed out.');

  heldUser.shift()!();
  await expect(page.locator('[aria-busy="false"]')).toHaveCount(1);
  for (const tab of [page, other]) {
    await tab.reload();
    await expect(tab.getByLabel('Email')).toBeVisible();
  }
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('auth-token')))).toEqual([]);
});
