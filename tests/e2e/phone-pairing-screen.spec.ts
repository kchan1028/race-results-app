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

// The auth client tells other tabs, and this page, through this channel. Posting here
// changes the account the pairing screen is following without waiting for a new sign-in.
function broadcastAccount(page: import('@playwright/test').Page, id: string | null) {
  return page.evaluate((userId) => {
    const sender = new BroadcastChannel('sb-127-auth-token');
    sender.postMessage(userId === null ? { event: 'SIGNED_OUT', session: null } : {
      event: 'SIGNED_IN',
      session: {
        access_token: 'fixture-access-token',
        refresh_token: 'fixture-refresh-token',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: userId, aud: 'authenticated', email: 'official@example.test' },
      },
    });
    sender.close();
  }, id);
}

test('copy reads the saved phone id again before writing it', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // Keep the browser's own Storage methods: writes through them reach no listener
  // in this tab, so the screen keeps the old id and only Copy's own read can find a change.
  await page.addInitScript(() => {
    const raw = window as Window & { rawStorage?: { set: Storage['setItem']; remove: Storage['removeItem'] } };
    raw.rawStorage = { set: Storage.prototype.setItem, remove: Storage.prototype.removeItem };
  });
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  const stored = '20000000-0000-4000-8000-000000000099';
  const before = await shown.innerText();
  await page.evaluate((id) => {
    const { rawStorage } = window as Window & { rawStorage?: { set: Storage['setItem'] } };
    rawStorage!.set.call(localStorage, 'race-results-device-id', id);
  }, stored);
  await expect(shown).toHaveText(before);
  await copy.click();
  await expect(shown).toHaveText(stored);
  await expect(page.getByRole('status')).toHaveText('Phone id copied. Give it to the official.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(stored);

  await page.evaluate(async () => { await navigator.clipboard.writeText('sentinel'); });
  await page.evaluate(() => {
    const { rawStorage } = window as Window & { rawStorage?: { remove: Storage['removeItem'] } };
    rawStorage!.remove.call(localStorage, 'race-results-device-id');
  });
  await expect(shown).toHaveText(stored);
  await copy.click();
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

test('a browser without Web Locks gets no phone id @smoke', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      configurable: true,
      get() { return undefined; },
    });
  });
  await page.goto('/time/pair');
  await expect(page.getByRole('status')).toHaveText('This browser can’t keep a phone id. Update it, or use another phone.');
  await expect(page.locator('#phone-id')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Copy phone id' })).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBeNull();
});

test('two tabs keep one phone id, and a blocked store explains the failure @smoke', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const other = await page.context().newPage();
  await signIn(other, 'fixture-official');
  await Promise.all([page.goto('/time/pair'), other.goto('/time/pair')]);
  const phoneId = page.locator('#phone-id');
  await expect(phoneId).toHaveText(/[0-9a-f-]{36}/i);
  await expect(other.locator('#phone-id')).toHaveText(await phoneId.innerText());
  await expect(page.getByRole('link', { name: 'Time a wave' })).toHaveAttribute('href', '/time');

  const blockedContext = await page.context().browser()!.newContext();
  const blocked = await blockedContext.newPage();
  await signIn(blocked, 'fixture-official');
  await blocked.addInitScript(() => {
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
  await page.evaluate(() => localStorage.setItem('race-results-sign-outs', '7'));
  await expect(shown).toHaveText(deviceId);
  expect(await page.evaluate(() => localStorage.getItem('race-results-sign-outs'))).toBe('7');
  await page.evaluate(() => {
    localStorage.removeItem('race-results-device-id');
  });
  await expect(shown).toHaveText('');
  await expect(copy).toBeDisabled();
  await page.evaluate((id) => {
    localStorage.setItem('race-results-device-id', id);
  }, deviceId);
  await expect(shown).toHaveText(deviceId);
  await page.evaluate(() => {
    const authKey = 'sb-127-auth-token';
    const auth = localStorage.getItem(authKey);
    localStorage.clear();
    if (auth) localStorage.setItem(authKey, auth);
  });
  await expect(shown).toHaveText('');
  await expect(copy).toBeDisabled();
});


test('the phone id requires staff sign-in @smoke', async ({ page }) => {
  await page.goto('/time/pair');
  await expect(page.getByRole('link', { name: 'Sign in to show this phone’s id' })).toHaveAttribute('href', '/sign-in');
  await expect(page.locator('#phone-id')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBeNull();
});

test('signing out while the claim waits for the lock saves no phone id', async ({ page, context }) => {
  await context.route('**/auth/v1/**', (route) => route.fulfill({ status: 204, json: {} }));
  const holder = await context.newPage();
  await signIn(holder, 'fixture-official');
  await holder.goto('/sign-in');
  // Hold the id lock in another tab so this tab's claim stays queued.
  await holder.evaluate(() => {
    void navigator.locks.request('race-results-device-id', () => new Promise<void>((resolve) => {
      (window as Window & { releaseLock?: () => void }).releaseLock = resolve;
    }));
  });

  await signIn(page, 'fixture-official');
  await page.goto('/time/pair');
  await expect(page.getByRole('button', { name: 'Copy phone id' })).toBeDisabled();
  // Sign out only once the holder has the lock and this page's claim is queued behind it.
  await expect.poll(() => page.evaluate(async () => {
    const { held = [], pending = [] } = await navigator.locks.query();
    const mine = (list: LockInfo[]) => list.filter((lock) => lock.name === 'race-results-device-id').length;
    return `${mine(held)}:${mine(pending)}`;
  })).toBe('1:1');
  await holder.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in to show this phone’s id' })).toBeVisible();

  await holder.evaluate(() => (window as Window & { releaseLock?: () => void }).releaseLock?.());
  // Any claim still queued would run before this one gets the lock.
  const saved = await page.evaluate(() => navigator.locks.request('race-results-device-id',
    () => localStorage.getItem('race-results-device-id')));
  expect(saved).toBeNull();
});

test('an account change cancels a queued phone id claim before the lock opens', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    const win = window as Window & { releaseLock?: () => void; claimSignals?: (AbortSignal | undefined)[] };
    // Hold the lock so the page's claims queue, then record each claim's signal.
    void navigator.locks.request('race-results-device-id', () => new Promise<void>((resolve) => { win.releaseLock = resolve; }));
    const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
    win.claimSignals = [];
    (navigator.locks as unknown as { request: (...args: unknown[]) => Promise<unknown> }).request = (...args: unknown[]) => {
      const options = args.length > 2 ? args[1] as { signal?: AbortSignal } : undefined;
      win.claimSignals!.push(options?.signal);
      return request(...args);
    };
  });
  await page.goto('/time/pair');
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  await expect(copy).toBeDisabled();
  const signals = () => page.evaluate(() => {
    const win = window as Window & { claimSignals?: (AbortSignal | undefined)[] };
    return (win.claimSignals ?? []).map((signal) => signal?.aborted ?? null);
  });
  await expect.poll(signals).toEqual([false]);

  await broadcastAccount(page, 'other-official');
  // The first account's claim was cancelled while still queued; only the new account's claim waits.
  await expect.poll(signals).toEqual([true, false]);

  await page.evaluate(() => (window as Window & { releaseLock?: () => void }).releaseLock?.());
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  await expect(copy).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBe(await shown.innerText());
});

test('a session change clears the phone id and drops a finished copy message', async ({ page, context }) => {
  await context.route('**/auth/v1/**', (route) => route.fulfill({ status: 204, json: {} }));
  await signIn(page, 'fixture-official');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = await shown.innerText();
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  await expect(page.getByRole('status')).toHaveText('Phone id copied. Give it to the official.');

  const holder = await context.newPage();
  await holder.goto('/sign-in');
  await holder.evaluate(() => {
    void navigator.locks.request('race-results-device-id', () => new Promise<void>((resolve) => {
      (window as Window & { releaseLock?: () => void }).releaseLock = resolve;
    }));
  });
  await expect.poll(() => holder.evaluate(() => Boolean((window as Window & { releaseLock?: () => void }).releaseLock))).toBe(true);

  await broadcastAccount(page, null);
  await expect(page.getByRole('link', { name: 'Sign in to show this phone’s id' })).toBeVisible();
  await broadcastAccount(page, 'fixture-official');

  const copy = page.getByRole('button', { name: 'Copy phone id' });
  await expect(copy).toBeDisabled();
  await expect(shown).toHaveText('');
  await expect(page.getByRole('status')).toHaveText('');

  await holder.evaluate(() => (window as Window & { releaseLock?: () => void }).releaseLock?.());
  await expect(shown).toHaveText(deviceId);
  await expect(page.getByRole('status')).toHaveText('');
  await expect(copy).toBeEnabled();
});

test('a finished copy does not put its message on a phone id that changed', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    const pending: Array<() => void> = [];
    const raw = window as Window & { finishCopy?: () => void; copied?: string };
    raw.finishCopy = () => pending.splice(0).forEach((finish) => finish());
    navigator.clipboard.writeText = (text: string) => new Promise<void>((resolve) => {
      raw.copied = text;
      pending.push(resolve);
    });
  });
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const first = await shown.innerText();
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  const next = '20000000-0000-4000-8000-0000000000ab';
  await page.evaluate((id) => localStorage.setItem('race-results-device-id', id), next);
  await expect(shown).toHaveText(next);
  await expect(page.getByRole('status')).toHaveText('');
  await page.evaluate(() => (window as Window & { finishCopy?: () => void }).finishCopy?.());
  await expect(shown).toHaveText(next);
  await expect(page.getByRole('status')).toHaveText('');
  expect(await page.evaluate(() => (window as Window & { copied?: string }).copied)).toBe(first);
});

test('a failed copy tells the timer to select the phone id', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = await shown.innerText();
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  await expect(page.getByRole('status')).toHaveText('Select the phone id and copy it for the official.');
  await expect(shown).toHaveText(deviceId);
});

test('a stored value that is not a phone id is replaced before it is shown', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => localStorage.setItem('race-results-device-id', 'not-a-phone-id'));
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBe(await shown.innerText());
});

test('a new stored phone id clears the earlier copy message', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/time/pair');
  await expect(page.locator('#phone-id')).toHaveText(/[0-9a-f-]{36}/i);
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  await expect(page.getByRole('status')).toHaveText('Phone id copied. Give it to the official.');
  const replacement = '20000000-0000-4000-8000-000000000042';
  await page.evaluate((id) => localStorage.setItem('race-results-device-id', id), replacement);
  await expect(page.locator('#phone-id')).toHaveText(replacement);
  await expect(page.getByRole('status')).toHaveText('');
});

test('a copy that finishes after the stored id changed does not confirm it', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const replacement = '20000000-0000-4000-8000-000000000077';
  // The clipboard write finishes only after storage has changed, with no storage event in between.
  await page.addInitScript((id) => {
    const rawSet = Storage.prototype.setItem;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { rawSet.call(localStorage, 'race-results-device-id', id); } },
    });
  }, replacement);
  await page.goto('/time/pair');
  await expect(page.locator('#phone-id')).toHaveText(/[0-9a-f-]{36}/i);
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  await expect(page.locator('#phone-id')).toHaveText(replacement);
  await expect(page.getByRole('status')).toHaveText('');
});

test('a copy that finishes after the phone id was removed does not confirm it', async ({ page }) => {
  await signIn(page, 'fixture-official');
  // Removal during the write publishes no storage event, so only the copy result can clear the screen.
  await page.addInitScript(() => {
    const rawRemove = Storage.prototype.removeItem;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { rawRemove.call(localStorage, 'race-results-device-id'); } },
    });
  });
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  await copy.click();
  await expect(shown).toHaveText('');
  await expect(copy).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText('');
  expect(await page.evaluate(() => localStorage.getItem('race-results-device-id'))).toBeNull();
});

test('a copy that finishes after the same person signs in again does not confirm the new session', async ({ page, context }) => {
  await context.route('**/auth/v1/**', (route) => route.fulfill({ status: 204, json: {} }));
  await signIn(page, 'fixture-official');
  await page.addInitScript(() => {
    const pending: Array<() => void> = [];
    const raw = window as Window & { finishCopy?: () => void; copying?: string };
    raw.finishCopy = () => pending.splice(0).forEach((finish) => finish());
    navigator.clipboard.writeText = (text: string) => new Promise<void>((resolve) => {
      raw.copying = text;
      pending.push(resolve);
    });
  });
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = await shown.innerText();
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { copying?: string }).copying ?? '')).toBe(deviceId);

  await broadcastAccount(page, null);
  await expect(page.getByRole('link', { name: 'Sign in to show this phone’s id' })).toBeVisible();
  await broadcastAccount(page, 'fixture-official');
  await expect(shown).toHaveText(deviceId);
  await expect(page.getByRole('status')).toHaveText('');

  await page.evaluate(() => (window as Window & { finishCopy?: () => void }).finishCopy?.());
  await expect(shown).toHaveText(deviceId);
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Copy phone id' })).toBeEnabled();
});

test('the same stored phone id keeps the copy message, and removing it clears that message', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = await shown.innerText();
  await page.getByRole('button', { name: 'Copy phone id' }).click();
  await expect(page.getByRole('status')).toHaveText('Phone id copied. Give it to the official.');

  await page.evaluate((id) => localStorage.setItem('race-results-device-id', id), deviceId);
  // The storage listener runs before the next paint. Wait for that paint so a cleared message cannot pass early.
  await expect.poll(() => page.evaluate(() => new Promise<string>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      resolve(document.querySelector('[role="status"]')?.textContent ?? '');
    }));
  }))).toBe('Phone id copied. Give it to the official.');
  await expect(shown).toHaveText(deviceId);

  await page.evaluate(() => localStorage.removeItem('race-results-device-id'));
  await expect(shown).toHaveText('');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Copy phone id' })).toBeDisabled();
});
