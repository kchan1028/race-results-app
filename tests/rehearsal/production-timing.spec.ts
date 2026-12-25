// @covers src/app/(public)/**
// @covers src/server/public-results.ts
// @covers src/app/official/**
import { expect, test, type BrowserContext } from '@playwright/test';
import { openReviewFolds } from '../e2e/wave-review-folds';

async function signInFixture(context: BrowserContext, token: string, id: string) {
  await context.addInitScript(({ accessToken, account }) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: accessToken,
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: account, aud: 'authenticated', email: `${accessToken}@example.test` },
    }));
  }, { accessToken: token, account: id });
}

const gunTimeMs = 1_000; // The fixture starter’s measured gun time.

async function recordGunTime(starter: BrowserContext, wave: string) {
  await signInFixture(starter, 'fixture-starter', '10000000-0000-4000-8000-000000000003');
  const page = await starter.newPage();
  await page.clock.setFixedTime(gunTimeMs);
  await page.route('**/rest/v1/rpc/timing_server_epoch_ms', (route) => route.fulfill({ json: gunTimeMs }));
  await page.goto('/sign-in');
  await page.getByRole('link', { name: 'Start a wave' }).click();
  await page.getByLabel('Wave', { exact: true }).selectOption(wave);
  await page.getByRole('button', { name: 'Record gun time' }).click();
  await expect(page.getByRole('status')).toHaveText('Gun time saved.');
}

test('the timing console and judge complete the synthetic freeze and comparison', async ({ browser, request }) => {
  const timer = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const judge = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const starter = await browser.newContext({ viewport: { width: 320, height: 700 } });
  const wave = '20000000-0000-4000-8000-000000000003';
  const firstFinishMs = Date.now();
  const sheet = Array.from({ length: 12 }, (_, index) => ({
    bib: 101 + index, place: index + 1, finishMs: firstFinishMs + index * 250,
  }));
  try {
    await signInFixture(timer, 'fixture-timer', '10000000-0000-4000-8000-000000000002');
    const timingPage = await timer.newPage();
    await timingPage.goto('/sign-in');
    await timingPage.getByRole('link', { name: 'Time a wave' }).click();
    await timingPage.getByRole('link', { name: 'Fixture crit · Fixture wave' }).click();
    await expect(timingPage.getByText('No saved gun time')).toBeVisible();

    await test.step('Starter records the wave’s gun time on the phone', async () => {
      await recordGunTime(starter, wave);
    });

    await timingPage.bringToFront();
    await expect(timingPage.getByText(/^Wave time /)).toBeVisible({ timeout: 10_000 });
    await signInFixture(judge, 'fixture-official', '10000000-0000-4000-8000-000000000001');
    const judgingPage = await judge.newPage();
    let replyLost = false;
    await timingPage.route('**/rest/v1/crossings?*', async (route) => {
      if (replyLost) return route.continue();
      replyLost = true;
      const stored = await route.fetch({ maxRetries: 0 });
      expect(stored.status()).toBe(201);
      await route.abort('connectionreset');
    });

    await test.step('Undo an accidental Mark, then capture bib 101 and an unknown rider offline', async () => {
      await expect(timingPage.getByText('0 waiting to sync')).toBeVisible();
      await expect.poll(() => timingPage.evaluate(async () => {
        return !!navigator.serviceWorker.controller && !!(await caches.match(window.location.href));
      })).toBe(true);
      await timer.setOffline(true);
      await timingPage.clock.setFixedTime(sheet[0].finishMs - 250);
      await timingPage.getByRole('button', { name: 'Unknown rider' }).click();
      await expect(timingPage.getByText('Unknown rider saved on this device.')).toBeVisible();
      await timingPage.getByRole('button', { name: 'Undo last crossing' }).click();
      await expect(timingPage.getByText('Undo saved on this device.')).toBeVisible();

      const input = timingPage.getByRole('textbox', { name: 'Bib number' });
      await timingPage.clock.setFixedTime(sheet[0].finishMs);
      await input.fill('101');
      await input.press('Enter');
      await expect(timingPage.getByText('Bib 101 saved on this device.')).toBeVisible();
      await timingPage.clock.setFixedTime(sheet[2].finishMs);
      await timingPage.getByRole('button', { name: 'Unknown rider' }).click();
      await expect(timingPage.getByText('Unknown rider saved on this device.')).toBeVisible();
      await expect(timingPage.getByText('4 waiting to sync')).toBeVisible();
      await timingPage.reload();
      await expect(timingPage.getByText('4 waiting to sync')).toBeVisible();
      const recent = timingPage.getByRole('list', { name: 'Recent queued crossings' });
      await expect(recent.getByRole('listitem')).toHaveText(['Unknown rider', 'Bib 101']);
      await timingPage.screenshot({ path: test.info().outputPath('offline-captures.png') });
      for (const { bib, finishMs } of sheet.slice(3)) {
        await timingPage.clock.setFixedTime(finishMs);
        await input.fill(String(bib));
        await input.press('Enter');
        await expect(timingPage.getByText(`Bib ${bib} saved on this device.`)).toBeVisible();
      }
      // setFixedTime fixes Date for captures and leaves the browser's setTimeout running.
      await timingPage.getByRole('button', { name: 'Hold to end wave' }).click({ delay: 1_050 });
      await expect(timingPage.getByText('Wave ended. Recorded 12 crossings.')).toBeVisible();
    });

    await test.step('Reconnect and retry the lost acknowledgment', async () => {
      await timer.setOffline(false);
      const retry = timingPage.getByRole('button', { name: 'Retry sync' });
      await expect(retry).toBeVisible();
      await retry.click();
      await expect(timingPage.getByText('0 waiting to sync')).toBeVisible();
      // The unknown rider leaves this wave to the official.
      await expect(timingPage.getByText('An official needs to approve this wave on Wave review: some crossings need fixing.')).toBeVisible();
    });

    await test.step('Save the start source reported by the starter', async () => {
      await judgingPage.goto('/sign-in');
      await judgingPage.getByRole('link', { name: 'Review a wave' }).click();
      await judgingPage.getByRole('link', { name: /Fixture wave.*Fixture crit/ }).click();
      const gunTime = judgingPage.getByRole('region', { name: 'Gun time' });
      await expect(gunTime.getByText(/Saved.*Starter’s phone/)).toBeVisible();
      await gunTime.getByLabel('Start source').selectOption('radio');
      await gunTime.getByRole('button', { name: 'Save gun time' }).click();
      await expect(gunTime.getByText(/Saved.*Radio/)).toBeVisible();
      await openReviewFolds(judgingPage);
    });

    await test.step('Identify the measured wheel for bib 103 from video', async () => {
      await judgingPage.getByText('Correct a measured bib', { exact: true }).click();
      const form = judgingPage.getByRole('form', { name: 'Correct a measured bib' });
      const crossings = form.getByLabel('Measured crossing');
      const unknown = crossings.getByRole('option', { name: /Unknown rider/ });
      const crossingId = await unknown.getAttribute('value');
      await crossings.selectOption(crossingId!);
      await form.getByLabel('Corrected bib').fill('103');
      await form.getByLabel('Correction evidence').selectOption('video');
      await form.getByRole('button', { name: 'Save corrected bib' }).click();
      await expect(judgingPage.getByText('Measured crossing saved for bib 103.')).toBeVisible();
      await expect(judgingPage.getByText('0 crossings to fix')).toBeVisible();
    });

    await test.step('Place bib 102 before 103 from video', async () => {
      await expect(judgingPage.getByText('1 of 1 device reports matched')).toBeVisible();
      await judgingPage.getByLabel('Rider bib').fill('102');
      await judgingPage.getByLabel('Place before').selectOption({ label: 'Bib 103' });
      await judgingPage.getByLabel('Evidence', { exact: true }).selectOption({ label: 'Video' });
      await judgingPage.getByRole('button', { name: 'Save placement' }).click();
      await expect(judgingPage.getByText('Bib 102 placed without a measured time.')).toBeVisible();
    });

    await test.step('Record a free lap', async () => {
      await judgingPage.getByText('Rider rulings', { exact: true }).click();
      await judgingPage.getByLabel('Rider bib for ruling').selectOption({ label: '101' });
      const ruling = judgingPage.getByRole('form', { name: 'Ruling for bib 101' });
      await ruling.getByLabel('Ruling', { exact: true }).selectOption('free_lap');
      await ruling.getByLabel('Free lap reason').fill('Fixture verified incident');
      await ruling.getByLabel('Ruling source').selectOption('judge');
      await ruling.getByRole('button', { name: 'Save ruling' }).click();
      await expect(judgingPage.getByText('Ruling saved for bib 101.')).toBeVisible();
    });

    await test.step('Freeze, replay, then load the official rows', async () => {
      await expect(judgingPage.getByRole('list', { name: 'Lap rulings to confirm' })).toHaveText('Bib 101 · Free lap · Fixture verified incident');
      await judgingPage.getByRole('button', { name: 'Approve results' }).click();
      await judgingPage.getByRole('dialog', { name: 'Approve these results?' }).getByRole('button', { name: 'Approve results', exact: true }).click();
      await expect(judgingPage.getByText('Gun time is locked after freeze.')).toBeVisible();
      await expect(judgingPage.getByText('Snapshot 1 saved.')).toBeVisible();
      const first = judgingPage.getByRole('list', { name: 'Approved results' }).getByRole('listitem');
      await expect(first).toHaveCount(12);
      await expect(first.nth(0)).toContainText('Place 1 · Bib 101');
      await expect(first.nth(1)).toHaveText('Place 2 · Bib 102 · No measured time');
      await expect(first.nth(2)).toContainText('Place 3 · Bib 103');

      const response = await request.get(`/api/waves/${wave}/freeze?snapshot=1`, {
        headers: { Authorization: 'Bearer fixture-official' },
      });
      expect(response.ok()).toBeTruthy();
      const snapshot = await response.json();
      expect(snapshot.results.map(({ bib, place }: { bib: number; place: number }) => ({ bib, place })))
        .toEqual(sheet.map(({ bib, place }) => ({ bib, place })));
      const officialRows = sheet.map(({ bib, place, finishMs }) =>
        [bib, 'OK', place, 0, finishMs - gunTimeMs, 'solo'].join('\t'),
      );
      await judgingPage.getByLabel('Official results for snapshot 1').fill(officialRows.join('\n'));
      await judgingPage.getByRole('button', { name: 'Preview official rows' }).click();
      await judgingPage.getByRole('button', { name: 'Load and compare' }).click();
      await expect(judgingPage.getByRole('heading', { name: 'Verdict PASS' })).toBeVisible();
      await expect(judgingPage.getByRole('list', { name: 'Explained differences' })).toContainText('Bib 102');
      await expect(judgingPage.getByText('12 of 12 official finishers captured')).toBeVisible();
      await judgingPage.screenshot({ path: test.info().outputPath('frozen-comparison.png') });
    });
  } finally {
    await Promise.all([timer.close(), judge.close(), starter.close()]);
  }
});

test('a clean wave is approved when its timer ends it, without an official', async ({ browser }) => {
  const timer = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const judge = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const starter = await browser.newContext({ viewport: { width: 320, height: 700 } });
  const firstFinishMs = Date.now();
  const finishers = [202, 201, 203]; // Not in bib order, so the places must come from the crossings.
  try {
    await recordGunTime(starter, '20000000-0000-4000-8000-000000000006');
    await signInFixture(timer, 'fixture-timer', '10000000-0000-4000-8000-000000000002');
    const timingPage = await timer.newPage();

    await test.step('Capture every rider, then end the wave', async () => {
      await timingPage.goto('/sign-in');
      await timingPage.getByRole('link', { name: 'Time a wave' }).click();
      await timingPage.getByRole('link', { name: 'Fixture crit · Clean wave' }).click();
      await expect(timingPage.getByText(/^Wave time /)).toBeVisible();
      const input = timingPage.getByRole('textbox', { name: 'Bib number' });
      for (const [index, bib] of finishers.entries()) {
        await timingPage.clock.setFixedTime(firstFinishMs + index * 250);
        await input.fill(String(bib));
        await input.press('Enter');
        await expect(timingPage.getByText(`Bib ${bib} saved on this device.`)).toBeVisible();
      }
      await timingPage.getByRole('button', { name: 'Hold to end wave' }).click({ delay: 1_050 });
      await expect(timingPage.getByText('Results approved automatically.')).toBeVisible();
      await timingPage.screenshot({ path: test.info().outputPath('automatic-approval.png') });
    });

    await test.step('The official opens the approved results on Wave review', async () => {
      await signInFixture(judge, 'fixture-official', '10000000-0000-4000-8000-000000000001');
      const judgingPage = await judge.newPage();
      await judgingPage.goto('/sign-in');
      await judgingPage.getByRole('link', { name: 'Review a wave' }).click();
      await judgingPage.getByRole('link', { name: /Clean wave.*Fixture crit/ }).click();
      await judgingPage.getByRole('button', { name: 'Open snapshot 1' }).click();
      const approved = judgingPage.getByRole('list', { name: 'Approved results' }).getByRole('listitem');
      await expect(approved).toHaveText(finishers.map((bib, index) =>
        new RegExp(`^Place ${index + 1} · Bib ${bib} · \\d+\\.\\d{3} s$`)));
      // The phone adds its measured clock offset to every capture, so the gaps are exact and the times are close.
      const timesMs = (await approved.allTextContents()).map((row) => Math.round(Number(row.match(/([\d.]+) s$/)![1]) * 1000));
      expect(timesMs.map((ms) => ms - timesMs[0])).toEqual([0, 250, 500]);
      expect(Math.abs(timesMs[0] - (firstFinishMs - gunTimeMs))).toBeLessThan(1_000);
    });
  } finally {
    await Promise.all([timer.close(), judge.close(), starter.close()]);
  }
});

// Uses the results that the two tests above approved.
test('released results give the series its standings', async ({ browser }) => {
  const organizer = await browser.newContext();
  const visitor = await browser.newContext({ viewport: { width: 320, height: 700 } });
  try {
    await signInFixture(organizer, 'fixture-organizer', '10000000-0000-4000-8000-000000000004');
    const admin = await organizer.newPage();
    const page = await visitor.newPage();
    let standings = '';

    await test.step('The organizer sets up a series that counts the event twice', async () => {
      await admin.goto('/admin/events/series');
      await admin.getByLabel('Series name').fill('Fixture series');
      await admin.getByLabel('Points for each place').fill('20, 17');
      await admin.getByRole('checkbox', { name: /Fixture crit/ }).check();
      await admin.getByLabel('Points multiplier for Fixture crit').fill('2');
      await admin.getByRole('button', { name: 'Save series' }).click();
      await expect(admin.getByText('Series saved.')).toBeVisible();
      standings = (await admin.getByRole('link', { name: 'View public standings' }).getAttribute('href'))!;
    });

    await test.step('A visitor sees the series only once its event is published', async () => {
      expect((await page.goto(standings))?.status()).toBe(404);
      await admin.goto('/admin/events/visibility');
      await admin.getByLabel('Publish event page').check();
      await admin.getByRole('button', { name: 'Save visibility' }).click();
      await expect(admin.getByText('Visibility saved.')).toBeVisible();
      await page.goto(standings);
      await expect(page.getByRole('heading', { level: 1, name: 'Fixture series' })).toBeVisible();
      await expect(page.getByText('Standings will appear here when results are released.')).toBeVisible();
      await expect(page.getByText('Results pending')).toBeVisible();
    });

    await test.step('The organizer releases both waves', async () => {
      for (const wave of ['Fixture wave', 'Clean wave']) {
        const row = admin.getByRole('listitem').filter({ hasText: wave });
        await row.getByRole('button', { name: 'Release snapshot 1' }).click();
        await admin.getByRole('dialog').getByRole('button', { name: 'Release this result' }).click();
        await expect(row.getByText('Released snapshot 1')).toBeVisible();
      }
    });

    await test.step('The visitor follows the event page to provisional standings', async () => {
      await page.goto('/e/20000000-0000-4000-8000-000000000002');
      await expect(page.getByText('Part of Fixture series.')).toBeVisible();
      await page.getByRole('link', { name: 'See series standings' }).click();
      await expect(page).toHaveURL(standings);
      await expect(page.getByText('Provisional standings')).toBeVisible();
      await expect(page.getByText('2× points')).toBeVisible();
      const eventMeta = page.locator('.directory-list .event-meta').first();
      await expect(eventMeta).toHaveCSS('font-weight', '400');
      await expect(eventMeta).toHaveCSS('font-size', '14px');
      const rows = (category: string) => page.getByRole('table', { name: `Standings for ${category}` }).locator('tbody tr');
      await expect(rows('A')).toHaveText(['1Fixture rider 10140', '2Fixture rider 10234']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: test.info().outputPath('standings-phone.png'), fullPage: true });

      await page.getByLabel('Category').selectOption('B');
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(page).toHaveURL(/\?cat=B&rider=$/);
      await expect(rows('B')).toHaveText(['1Fixture rider 20240', '2Fixture rider 20134']);
      await page.getByRole('searchbox', { name: 'Find a rider' }).fill('201');
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(rows('B')).toHaveText(['2Fixture rider 20134']);
      await page.getByRole('searchbox', { name: 'Find a rider' }).fill('nobody');
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(page.getByText('No riders match this search.')).toBeVisible();

      await page.goto(`${standings}?cat=${encodeURIComponent(' b ')}&rider=${encodeURIComponent(`  ${'x'.repeat(120)}  `)}`);
      await expect(page.getByLabel('Category')).toHaveValue('B');
      await expect(page.getByRole('searchbox', { name: 'Find a rider' })).toHaveValue('x'.repeat(100));
      await page.goto(`${standings}?cat=not-a-category`);
      await expect(page.getByLabel('Category')).toHaveValue('A');
      await expect(page.getByRole('table', { name: 'Standings for A' })).toBeVisible();

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 1100, height: 800 });
      await page.goto(standings);
      await page.getByRole('button', { name: 'Dark mode' }).click();
      await page.screenshot({ path: test.info().outputPath('standings-desktop-dark.png'), fullPage: true });
    });
  } finally {
    await Promise.all([organizer.close(), visitor.close()]);
  }
});

// Uses the clean wave, which the test above released.
test('an official signs off released results, which locks them until they are reopened', async ({ browser, request }) => {
  const organizer = await browser.newContext();
  const judge = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const visitor = await browser.newContext({ viewport: { width: 320, height: 700 } });
  try {
    await signInFixture(judge, 'fixture-official', '10000000-0000-4000-8000-000000000001');
    await signInFixture(organizer, 'fixture-organizer', '10000000-0000-4000-8000-000000000004');
    const official = await judge.newPage();
    const admin = await organizer.newPage();
    const page = await visitor.newPage();
    const publicWave = '/e/20000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000006';
    const provisional = page.getByText('Provisional results');
    const mayChange = page.getByText('Placings may change after official review.');

    await test.step('The official opens sign-off from Wave review and signs', async () => {
      await official.goto('/review');
      await official.getByRole('link', { name: /Clean wave.*Fixture crit/ }).click();
      await official.getByRole('link', { name: 'Sign off released results' }).click();
      await expect(official.getByText('3 finishers')).toBeVisible();
      await official.getByRole('button', { name: 'Sign off results' }).click();
      await official.getByRole('dialog').getByRole('button', { name: 'Sign off results' }).click();
      await expect(official.getByText('Results signed off.')).toBeVisible();
      await expect(official.getByText('You signed snapshot 1 on')).toBeVisible();
      await official.screenshot({ path: test.info().outputPath('signed-off.png'), fullPage: true });
    });

    await test.step('The public page says Official only once the pilot ends', async () => {
      await page.goto(publicWave);
      await expect(provisional).toBeVisible();
      await expect(mayChange).toBeVisible();
      const ended = await request.post('http://127.0.0.1:3155/fixture/end-pilot', {
        headers: { apikey: 'fixture-public', Authorization: 'Bearer fixture-organizer' },
      });
      expect(ended.ok()).toBe(true);
      await page.reload();
      await expect(page.getByText('Official results')).toBeVisible();
      await expect(mayChange).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath('official-phone.png'), fullPage: true });
      await page.goto('/e/20000000-0000-4000-8000-000000000002');
      await expect(page.getByRole('link', { name: /Clean wave/ })).toContainText('Official results');
      await expect(page.getByRole('link', { name: /Fixture wave/ })).toContainText('Provisional results');
    });

    await test.step('The organizer cannot withdraw signed results', async () => {
      await admin.goto('/admin/events/visibility');
      const row = admin.getByRole('listitem').filter({ hasText: 'Clean wave' });
      await row.getByRole('button', { name: 'Withdraw results' }).click();
      await expect(admin.getByText('An official signed off these results, so they’re locked.')).toBeVisible();
      await expect(row.getByText('Released snapshot 1')).toBeVisible();
    });

    await test.step('Reopening needs a reason and makes the results provisional again', async () => {
      await official.getByLabel('Reason').fill('Late protest about the sprint');
      await official.getByRole('button', { name: 'Reopen results' }).click();
      const log = official.getByRole('list', { name: 'Changes since release' }).getByRole('listitem');
      await expect(log).toHaveText([/^Snapshot 1 reopened · Reason: Late protest about the sprint\s*You/, /^Snapshot 1 signed off\s*You/,
        /^Snapshot 1 released\s*Another staff member/]);
      await page.goto(publicWave);
      await expect(provisional).toBeVisible();
    });
  } finally {
    await Promise.all([organizer.close(), judge.close(), visitor.close()]);
  }
});
