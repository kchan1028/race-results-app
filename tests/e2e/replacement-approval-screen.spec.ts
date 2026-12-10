// @covers src/app/review/handoff/**
// @covers src/app/review/page.tsx
import { expect, test, type Page } from '@playwright/test';

async function sharedRadius(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.borderRadius = getComputedStyle(document.documentElement).getPropertyValue('--radius');
    document.body.append(probe);
    const radius = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    return radius;
  });
}

const currentPhone = '10000000-0000-4000-8000-000000000001';

function signIn(page: import('@playwright/test').Page, id: string) {
  return page.addInitScript((userId) => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: userId, aud: 'authenticated', email: 'official@example.test' },
  })), id);
}

test('an official approves the id shown on the replacement phone @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signIn(page, 'fixture-official');
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = await shown.innerText();
  await page.reload();
  await expect(shown).toHaveText(deviceId);
  const copy = page.getByRole('button', { name: 'Copy phone id' });
  expect((await copy.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  await copy.click();
  await expect(page.getByRole('status')).toHaveText(/Phone id copied|Select the phone id/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  const waves = [{
    race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
    wave_name: 'Wave A', device_id: currentPhone,
  }];
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => route.fulfill({ json: waves }));
  const writes: unknown[] = [];
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => {
    writes.push(route.request().postDataJSON());
    return writes.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: 1_700_000_000_000 });
  });

  await page.goto('/review/handoff');
  const approve = page.getByRole('button', { name: 'Approve replacement' });
  // The wave field and the phone id use the shared corner radius, not a separate 0.5rem.
  const radius = await sharedRadius(page);
  const wave = page.getByLabel('Wave');
  const phone = page.getByLabel('Replacement phone id');
  await expect(wave).toHaveCSS('border-top-left-radius', radius);
  await expect(wave).toHaveCSS('border-bottom-right-radius', radius);
  await expect(phone).toHaveCSS('border-top-left-radius', radius);
  await expect(phone).toHaveCSS('border-bottom-right-radius', radius);
  await expect(approve).toBeDisabled();
  await page.getByLabel('Wave').selectOption('wave-a');
  await expect(page.getByText(currentPhone)).toBeVisible();
  await expect(page.getByText(`Current phone ${currentPhone}. The old phone can still sync crossings it already queued.`)).toBeVisible();
  await expect(page.getByRole('option', { name: 'Fixture Omnium · Wave A · 2030-04-07' })).toBeAttached();
  expect((await page.getByLabel('Wave').boundingBox())?.height).toBeGreaterThanOrEqual(56);
  expect((await page.getByLabel('Replacement phone id').boundingBox())?.height).toBeGreaterThanOrEqual(56);
  expect((await approve.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByLabel('Replacement phone id').fill('not-a-phone');
  await approve.click();
  await expect(page.getByRole('status')).toHaveText('Enter the id shown on the replacement phone.');
  expect(writes).toEqual([]);

  await page.getByLabel('Replacement phone id').fill(`  ${deviceId}  `);
  await expect(page.getByRole('status')).toHaveText('');
  await approve.click();
  await expect(page.getByRole('status')).toHaveText(/Couldn’t confirm the approval/);
  await expect(page.getByLabel('Wave')).toBeDisabled();
  // The approval may have gone through, so the old phone is not shown as current.
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry approval' }).click();
  await expect(page.getByRole('status')).toHaveText(/Replacement phone approved/);
  await expect(page.getByLabel('Replacement phone id')).toHaveValue('');
  const expected = {
    wave_id: 'wave-a',
    expected_device_id: currentPhone,
    replacement_device_id: deviceId,
  };
  expect(writes).toEqual([expected, expected]);
});

test('an approval stays visible when the wave list fails to refresh', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.goto('/time/pair');
  const shown = page.locator('#phone-id');
  await expect(shown).toHaveText(/[0-9a-f-]{36}/i);
  const deviceId = (await shown.innerText()).trim();
  let approved = false;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    if (approved) return route.fulfill({ status: 500, json: { message: 'unavailable' } });
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: currentPhone,
    }] });
  });
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => {
    approved = true;
    return route.fulfill({ json: 1_700_000_000_000 });
  });
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill(deviceId);
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toHaveText(/Replacement phone approved/);
  await expect(page.getByRole('status')).toContainText('Couldn’t refresh the wave list.');
  // The listed current phone is out of date, so it is hidden and a second approval waits for a fresh list.
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve replacement' })).toBeDisabled();
  approved = false;
  await page.getByRole('button', { name: 'Refresh waves' }).click();
  await expect(page.getByRole('button', { name: 'Refresh waves' })).toHaveCount(0);
  await expect(page.getByText(`Current phone ${currentPhone}`)).toBeVisible();
  await page.getByLabel('Replacement phone id').fill(deviceId);
  await expect(page.getByRole('button', { name: 'Approve replacement' })).toBeEnabled();
});

test('a stalled wave list can be retried', async ({ page }) => {
  await signIn(page, 'fixture-official');
  let attempts = 0;
  let hung: import('@playwright/test').Route | undefined;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', async (route) => {
    attempts += 1;
    if (attempts === 1) {
      hung = route;
      return;
    }
    await route.fulfill({
      json: [{
        race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
        wave_name: 'Wave A', device_id: currentPhone,
      }],
    });
  });
  await page.goto('/review/handoff');
  await expect(page.getByText('Loading waves you can switch…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 12_000 });
  await hung?.abort('timedout').catch(() => {});
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel('Wave')).toBeVisible();
});

test('a stalled approval can be retried with the same phones', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => route.fulfill({
    json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: currentPhone,
    }],
  }));
  const writes: unknown[] = [];
  const replacement = '20000000-0000-4000-8000-000000000002';
  let hung: import('@playwright/test').Route | undefined;
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', async (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) {
      hung = route;
      return;
    }
    await route.fulfill({ json: 1_700_000_000_000 });
  });
  await page.goto('/review/handoff');
  await page.clock.install();
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill(replacement);
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('button', { name: 'Approving…' })).toBeDisabled();
  // Advance the clock only once the stub holds the first request, so the timeout aborts that one.
  await expect.poll(() => Boolean(hung)).toBe(true);
  await page.clock.fastForward(8_000);
  await expect(page.getByRole('button', { name: 'Retry approval' })).toBeEnabled();
  await hung?.abort('timedout').catch(() => {});
  await page.getByRole('button', { name: 'Retry approval' }).click();
  await expect(page.getByRole('status')).toHaveText(/Replacement phone approved/);
  const expected = {
    wave_id: 'wave-a',
    expected_device_id: currentPhone,
    replacement_device_id: replacement,
  };
  expect(writes).toEqual([expected, expected]);
});


test('replacement approval requires staff sign-in', async ({ page }) => {
  let requests = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', () => { requests += 1; });
  await page.goto('/review/handoff');
  await expect(page.getByRole('link', { name: 'Sign in to approve a replacement phone' })).toHaveAttribute('href', '/sign-in');
  expect(requests).toBe(0);
});

test('a refreshed list that drops the selected wave clears the selection', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const waveA = { race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07', wave_name: 'Wave A', device_id: currentPhone };
  const waveB = { ...waveA, race_id: 'wave-b', wave_name: 'Wave B' };
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    return route.fulfill({ json: lists === 1 ? [waveA, waveB] : [waveB] });
  });
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => route.fulfill({ json: 1_700_000_000_000 }));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill('20000000-0000-4000-8000-000000000002');
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toHaveText(/Replacement phone approved/);
  await expect(page.getByLabel('Wave')).toHaveValue('');
  await page.getByLabel('Wave').selectOption('wave-b');
  await page.getByLabel('Replacement phone id').fill('20000000-0000-4000-8000-000000000003');
  await expect(page.getByRole('button', { name: 'Approve replacement' })).toBeEnabled();
});

test('a wave that can no longer switch reloads the list before another approval', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const switched = '40000000-0000-4000-8000-000000000004';
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: lists === 1 ? currentPhone : switched,
    }] });
  });
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => route.fulfill({
    status: 400, json: { code: '55000', message: 'stale' },
  }));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill('20000000-0000-4000-8000-000000000002');
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toContainText('This wave can’t switch phones.');
  await expect(page.getByText(`Current phone ${switched}`)).toBeVisible();
  expect(lists).toBe(2);
  // The id was typed against the old phone; it must be entered again for the new one.
  await expect(page.getByLabel('Replacement phone id')).toHaveValue('');
});

test('changing the wave clears the replacement phone id', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const waveA = { race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07', wave_name: 'Wave A', device_id: currentPhone };
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => route.fulfill({
    json: [waveA, { ...waveA, race_id: 'wave-b', wave_name: 'Wave B' }],
  }));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill('20000000-0000-4000-8000-000000000002');
  await page.getByLabel('Wave').selectOption('wave-b');
  await expect(page.getByLabel('Replacement phone id')).toHaveValue('');
});

test('a refused approval unlocks the form instead of offering the same request again', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => route.fulfill({ json: [{
    race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07', wave_name: 'Wave A', device_id: currentPhone,
  }] }));
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => route.fulfill({
    status: 403, json: { code: 'PGRST301', message: 'forbidden' },
  }));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill('20000000-0000-4000-8000-000000000002');
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toHaveText('The approval was refused. Check the wave and the phone id, then try again.');
  await expect(page.getByRole('button', { name: 'Retry approval' })).toHaveCount(0);
  await expect(page.getByLabel('Wave')).toBeEnabled();
  await expect(page.getByLabel('Replacement phone id')).toBeEnabled();
});

test('a refusal after an approval with no answer reloads the list before showing a current phone', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const replacement = '20000000-0000-4000-8000-000000000002';
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    // The first attempt went through on the server, so the refreshed list shows the replacement.
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: lists === 1 ? currentPhone : replacement,
    }] });
  });
  let approvals = 0;
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => {
    approvals += 1;
    return approvals === 1 ? route.abort('connectionreset') : route.fulfill({ status: 403, json: { code: 'PGRST301', message: 'forbidden' } });
  });
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill(replacement);
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await page.getByRole('button', { name: 'Retry approval' }).click();
  await expect(page.getByRole('status')).toHaveText('The approval was refused. Check the wave and the phone id, then try again.');
  await expect(page.getByText(`Current phone ${replacement}`)).toBeVisible();
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
  expect(lists).toBe(2);
});

test('an approval with no answer can be set aside to check the wave list', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const replacement = '20000000-0000-4000-8000-000000000002';
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: lists === 1 ? currentPhone : replacement,
    }] });
  });
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => route.abort('connectionreset'));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill(replacement);
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('button', { name: 'Retry approval' })).toBeEnabled();
  await page.getByRole('button', { name: 'Check the wave list' }).click();
  await expect(page.getByText(`Current phone ${replacement}`)).toBeVisible();
  await expect(page.getByLabel('Wave')).toBeEnabled();
  await expect(page.getByLabel('Replacement phone id')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Retry approval' })).toHaveCount(0);
});

test('an approved replacement becomes the current phone @smoke', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const replacement = '20000000-0000-4000-8000-000000000002';
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: lists === 1 ? currentPhone : replacement,
    }] });
  });
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => route.fulfill({ json: 1_700_000_000_000 }));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill(replacement);
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toHaveText('Replacement phone approved. The timer can open Time a wave on that phone.');
  await expect(page.getByText(`Current phone ${replacement}`)).toBeVisible();
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
  await expect(page.getByLabel('Replacement phone id')).toHaveValue('');
  await expect(page.getByLabel('Wave')).toHaveValue('wave-a');
  expect(lists).toBe(2);
});

test('an approval stays on screen when the wave no longer needs a phone', async ({ page }) => {
  await signIn(page, 'fixture-official');
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    const wave = {
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: currentPhone,
    };
    return route.fulfill({ json: lists === 1 ? [wave] : [] });
  });
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => route.fulfill({ json: 1_700_000_000_000 }));
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill('20000000-0000-4000-8000-000000000002');
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toHaveText('Replacement phone approved. The timer can open Time a wave on that phone.');
  await expect(page.getByText('No open waves need a replacement phone.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve replacement' })).toHaveCount(0);
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
});

test('an official with nothing to switch sees that no wave needs a phone', async ({ page }) => {
  await signIn(page, 'fixture-official');
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => route.fulfill({ json: [] }));
  await page.goto('/review/handoff');
  await expect(page.getByText('No open waves need a replacement phone.')).toBeVisible();
  await expect(page.getByLabel('Wave')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve replacement' })).toHaveCount(0);
});

test('a failed wave list can be retried', async ({ page }) => {
  await signIn(page, 'fixture-official');
  let attempts = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    attempts += 1;
    if (attempts === 1) return route.fulfill({ status: 500, json: { message: 'unavailable' } });
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: currentPhone,
    }] });
  });
  await page.goto('/review/handoff');
  await expect(page.getByRole('status').filter({ hasText: 'Couldn’t load waves. Check your connection.' })).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel('Wave')).toBeVisible();
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
});

test('a server error keeps the same phones for retry', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const replacement = '20000000-0000-4000-8000-000000000002';
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => route.fulfill({
    json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: currentPhone,
    }],
  }));
  const writes: unknown[] = [];
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.fulfill({ status: 500, json: { code: '42501', message: 'assigned' } });
    return route.fulfill({ json: 1_700_000_000_000 });
  });
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  await page.getByLabel('Replacement phone id').fill(replacement);
  await page.getByRole('button', { name: 'Approve replacement' }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t confirm the approval. Retry to send the same phones.');
  await expect(page.getByText(`Current phone ${currentPhone}`)).toHaveCount(0);
  await expect(page.getByLabel('Wave')).toBeDisabled();
  await expect(page.getByLabel('Replacement phone id')).toBeDisabled();
  await expect(page.getByLabel('Replacement phone id')).toHaveValue(replacement);
  await page.getByRole('button', { name: 'Retry approval' }).click();
  await expect(page.getByRole('status')).toHaveText(/Replacement phone approved/);
  const expected = {
    wave_id: 'wave-a',
    expected_device_id: currentPhone,
    replacement_device_id: replacement,
  };
  expect(writes).toEqual([expected, expected]);
});

test('a definite refusal names the problem and keeps the typed id', async ({ page }) => {
  await signIn(page, 'fixture-official');
  const replacement = '20000000-0000-4000-8000-000000000002';
  let lists = 0;
  await page.route('**/rest/v1/rpc/list_my_open_device_handoffs', (route) => {
    lists += 1;
    return route.fulfill({ json: [{
      race_id: 'wave-a', event_name: 'Fixture Omnium', event_date: '2030-04-07',
      wave_name: 'Wave A', device_id: currentPhone,
    }] });
  });
  const refusals = [
    { code: '42501', id: replacement, message: 'You aren’t assigned to approve a phone for this wave.' },
    { code: '22023', id: currentPhone, message: 'Enter the id from the replacement phone, not the phone that is timing now.' },
    { code: '23505', id: replacement, message: 'That phone is already registered for this wave.' },
  ];
  let step = 0;
  const writes: unknown[] = [];
  await page.route('**/rest/v1/rpc/approve_timing_device_handoff', (route) => {
    writes.push(route.request().postDataJSON());
    const code = refusals[step]?.code ?? '42501';
    step += 1;
    return route.fulfill({ status: 400, json: { code, message: 'refused' } });
  });
  await page.goto('/review/handoff');
  await page.getByLabel('Wave').selectOption('wave-a');
  for (const [index, refusal] of refusals.entries()) {
    await page.getByLabel('Replacement phone id').fill(refusal.id);
    await page.getByRole('button', { name: 'Approve replacement' }).click();
    await expect(page.getByRole('status')).toHaveText(refusal.message);
    await expect(page.getByRole('button', { name: 'Retry approval' })).toHaveCount(0);
    await expect(page.getByLabel('Wave')).toBeEnabled();
    await expect(page.getByLabel('Replacement phone id')).toBeEnabled();
    await expect(page.getByLabel('Replacement phone id')).toHaveValue(refusal.id);
    await expect(page.getByText(`Current phone ${currentPhone}`)).toBeVisible();
    expect(lists).toBe(index + 2);
  }
  expect(writes).toEqual(refusals.map((refusal) => ({
    wave_id: 'wave-a',
    expected_device_id: currentPhone,
    replacement_device_id: refusal.id,
  })));
});
