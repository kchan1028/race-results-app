// @covers src/app/time/pair/**
// @covers src/client/phone-device.ts
import { expect, test } from '@playwright/test';

function signIn(page: import('@playwright/test').Page, id: string) {
  return page.addInitScript((userId) => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: userId, aud: 'authenticated', email: 'official@example.test' },
  })), id);
}

test('copy reads the saved phone id again before writing it', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  const stored = '20000000-0000-4000-8000-000000000099';
  await page.evaluate((id) => localStorage.setItem('race-results-device-id', id), stored);
  await copy.click();
  await expect(shown).toHaveText(stored);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(stored);

  await page.evaluate(async () => { await navigator.clipboard.writeText('sentinel'); });
  await page.evaluate(() => localStorage.removeItem('race-results-device-id'));
  await expect(shown).toHaveText('');
  await expect(copy).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText('');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('sentinel');
});

test('copy stays disabled until a phone id is saved', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      configurable: true,
      value: { request: () => new Promise(() => {}) },
    });
  });
  await page.goto('/time/pair');
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  await expect(copy).toBeDisabled();
  await expect(page.locator('#phone-id')).toHaveText('');
  await copy.click({ force: true });
  await expect(page.getByRole('status')).toHaveText('');
});

test('a phone id that cannot be read back is not shown for approval', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      configurable: true,
      get() { return undefined; },
    });
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'race-results-device-id') return null;
      return read.call(this, key);
    };
  });
  await page.goto('/time/pair');
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  await expect(copy).toBeDisabled();
  await expect(page.locator('#phone-id')).toHaveText('');
  await expect(page.getByRole('status')).toHaveText('This browser couldn’t save a phone id. Allow site data and reload.');
});

test('two tabs share one phone id without web locks', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const other = await page.context().newPage();
  await signIn(other, 'fixture-official');
  const hideLocks = () => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      configurable: true,
      get() { return undefined; },
    });
    const timers = window as unknown as {
      setTimeout: (fn: TimerHandler, ms?: number, ...args: unknown[]) => number;
    };
    const original = timers.setTimeout.bind(window);
    const holder = window as Window & { __heldClaims?: Array<() => void> };
    timers.setTimeout = (fn, ms, ...args) => {
      if (ms === 50 && typeof fn === 'function') {
        const held = holder.__heldClaims ?? [];
        held.push(() => { original(fn, 0); });
        holder.__heldClaims = held;
        return 0;
      }
      return original(fn, ms, ...args);
    };
  };
  await page.addInitScript(hideLocks);
  await other.addInitScript(hideLocks);
  await Promise.all([page.goto('/time/pair'), other.goto('/time/pair')]);
  const pending = () => page.evaluate(() => {
    const holder = window as Window & { __heldClaims?: Array<() => void> };
    const shown = document.querySelector('#phone-id')?.textContent ?? '';
    const stored = localStorage.getItem('race-results-device-id') ?? '';
    return `${navigator.locks === undefined ? 'nolocks' : 'locks'}:${holder.__heldClaims?.length ?? 0}:${stored.length}:${shown}`;
  });
  await expect.poll(pending).toBe('nolocks:1:36:');
  await expect(page.locator('#phone-id')).toHaveText('');
  await expect(other.locator('#phone-id')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Copy phone id' })).toBeDisabled();
  await expect(other.getByRole('button', { name: 'Copy phone id' })).toBeDisabled();
  const releaseClaims = () => {
    const holder = window as Window & { __heldClaims?: Array<() => void> };
    (holder.__heldClaims ?? []).splice(0).forEach((release) => release());
  };
  await page.evaluate(releaseClaims);
  await other.evaluate(releaseClaims);
  const shown = page.locator('#phone-id');
  await expect.poll(async () => {
    const first = (await shown.innerText()).trim();
    const second = (await other.locator('#phone-id').innerText()).trim();
    return first.length === 36 && first === second ? first : '';
  }).not.toBe('');
  const phoneId = (await shown.innerText()).trim();
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBe(phoneId);
  expect(await other.evaluate(() => localStorage.getItem('race-results-device-id'))).toBe(phoneId);
});

test('two tabs keep one phone id, and a blocked store explains the failure', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const other = await page.context().newPage();
  await signIn(other, 'fixture-official');
  await Promise.all([page.goto('/time/pair'), other.goto('/time/pair')]);
  const phoneId = page.locator('#phone-id');
  await expect(phoneId).toHaveText(/[0-9a-f-]{36}/i);
  await expect(other.locator('#phone-id')).toHaveText(await phoneId.innerText());

  const blockedContext = await page.context().browser()!.newContext();
  const blocked = await blockedContext.newPage();
  await signIn(blocked, 'fixture-official');
  await blocked.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      configurable: true,
      get() { return undefined; },
    });
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'race-results-device-id') throw new DOMException('quota', 'QuotaExceededError');
      write.call(this, key, value);
    };
  });
  await blocked.goto('/time/pair');
  const copy = blocked.getByRole('button', { name: 'Copy phone id' });
  await expect(copy).toBeDisabled();
  await expect(blocked.getByRole('status')).toHaveText('This browser couldn’t save a phone id. Allow site data and reload.');
  await copy.click({ force: true });
  await expect(blocked.getByRole('status')).toHaveText('This browser couldn’t save a phone id. Allow site data and reload.');
  await blockedContext.close();
});


test('removing the saved phone id clears the pairing screen', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = await shown.innerText();
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  await page.evaluate(() => {
    localStorage.removeItem('race-results-device-id');
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'race-results-device-id',
      newValue: null,
    }));
  });
  await expect(shown).toHaveText('');
  await expect(copy).toBeDisabled();
  await page.evaluate((id) => {
    localStorage.setItem('race-results-device-id', id);
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'race-results-device-id',
      newValue: id,
    }));
  }, deviceId);
  await expect(shown).toHaveText(deviceId);
  await page.evaluate(() => {
    const authKey = 'sb-127-auth-token';
    const auth = localStorage.getItem(authKey);
    localStorage.clear();
    if (auth) localStorage.setItem(authKey, auth);
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
  });
  await expect(shown).toHaveText('');
  await expect(copy).toBeDisabled();
});


test('the phone id requires staff sign-in', async ({ page }) => {
  await page.goto('/time/pair');
  await expect(page.getByRole('link', { name: 'Sign in to show this phone’s id' })).toHaveAttribute('href', '/sign-in');
  await expect(page.locator('#phone-id')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBeNull();
});
