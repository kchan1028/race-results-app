// @covers src/app/admin/import/**
// @covers src/app/globals.css
// @covers src/app/status-icon.tsx
import { expect, test, type Page } from '@playwright/test';

// All riders, licences and contact details below are fictional.
const bikeRegExport = [
  'First Name,Last Name,Email,Phone,Team,Category Entered,Bib,License Number,Date of Birth,Emergency Contact',
  'Ana,Rider,ana@example.test,555-0101,"Fixture Team, East",Women 1/2/3,101,F100001,1990-04-02,Pat 555-0199',
  'Ben,Rider,ben@example.test,555-0102,,Men 4/5,102,,1985-11-30,',
  'Cy,Rider,cy@example.test,555-0103,Fixture Team,,102,F100001,1991-06-07,Sam',
].join('\n') + '\n';

async function choose(page: Page, name: string, text: string) {
  await expect(page.getByLabel('Registration CSV')).toBeEnabled();
  await page.getByLabel('Registration CSV').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
}

test('a promoter previews a registration CSV with problems marked and no contact details @smoke', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await expect(page.getByRole('heading', { level: 1, name: 'Import riders' })).toBeVisible();
  await choose(page, 'fixture-export.csv', bikeRegExport);

  await expect(page.getByRole('heading', { name: 'fixture-export.csv' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('3 riders · 3 problems to fix');
  await expect(page.getByRole('main').getByRole('listitem')).toHaveText([
    'Row 4 has no category.',
    'Row 4 repeats bib 102 from row 3.',
    'Row 4 repeats licence F100001 from row 2.',
  ]);

  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole('columnheader')).toHaveText(['Row', 'Bib', 'Name', 'Team', 'Category', 'Licence', 'Birth year', 'Check']);
  await expect(rows.nth(1)).toContainText(['2', '101', 'Ana Rider', 'Fixture Team, East', 'Women 1/2/3', 'F100001', '1990', 'OK'].join(''));
  // A blank team and licence stay on the list and still read as OK.
  await expect(rows.nth(2)).toContainText(['3', '102', 'Ben Rider', '—', 'Men 4/5', '—', '1985', 'OK'].join(''));
  await expect(rows.nth(2).getByRole('cell').last()).toHaveText('OK');
  // Every bib on a staff screen is printed as a race-number chip.
  await expect(rows.nth(1).getByRole('cell').nth(1).locator('.bib')).toHaveText('101');
  await expect(rows.nth(3)).toContainText(['4', '102', 'Cy Rider', 'Fixture Team', '—', 'F100001', '1991', 'Fix'].join(''));
  await expect(rows.nth(3).getByRole('cell').last()).toHaveText('Fix');

  const text = await page.getByRole('main').innerText();
  for (const secret of ['example.test', '555-01', 'Pat', 'Sam', '1990-04-02', '1985-11-30', '1991-06-07']) expect(text).not.toContain(secret);
});

test('a blank bib is a dash and a numbered bib is a race-number chip @smoke', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'bibs.csv', [
    'Name,Category,Bib,Team',
    'Ada Rider,Women 1/2/3,7,Fixture Team',
    'Bea Rider,Men 4/5,,',
  ].join('\n') + '\n');

  await expect(page.getByRole('status')).toHaveText('2 riders · no problems found');
  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(3);
  const numbered = rows.nth(1).getByRole('cell').nth(1).locator('.bib');
  await expect(numbered).toHaveText('7');
  await expect(numbered).toHaveCSS('border-top-width', '5px');
  await expect(numbered).toHaveCSS('border-top-color', 'rgb(31, 79, 216)');
  const blank = rows.nth(2).getByRole('cell').nth(1);
  await expect(blank).toHaveText('—');
  await expect(blank.locator('.bib')).toHaveCount(0);
  await expect(page.getByText('Row 3 needs a bib before you can save. Add it to the CSV and choose the file again.')).toBeVisible();
});

test('a malformed or ambiguous file shows what to fix and no preview', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'broken.csv', 'Name,Category\nAna,"Women\n');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Row 2 opens a quoted field that never closes');
  await expect(page.getByRole('table')).toHaveCount(0);

  await choose(page, 'twice.csv', 'Name,Bib,bib\nAna,1,2\n');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('more than one "Bib" column');
});

test('the import screen fits a 320 px phone; the table scrolls inside its own box', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'fixture-export.csv', bikeRegExport);
  await expect(page.getByRole('table')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  // Keyboard users can focus the scroll box and reach the last column.
  const scroller = page.getByRole('region', { name: /Start list preview/ });
  await scroller.focus();
  await expect(scroller).toBeFocused();
  for (let press = 0; press < 10; press += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(() => scroller.evaluate((box) => box.scrollLeft)).toBeGreaterThan(0);
});

test('a slow earlier file never replaces the preview of a later one', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  // Hold the first read until the second file has been chosen and shown.
  await page.evaluate(() => {
    const original = File.prototype.text;
    let first = true;
    File.prototype.text = function () {
      if (!first) return original.call(this);
      first = false;
      const read = original.call(this);
      return new Promise((resolve) => {
        // Resolves only once the text is ready, so the test can wait for the stale update to land.
        (window as unknown as { releaseFirst: () => Promise<void> }).releaseFirst = async () => resolve(await read);
      });
    };
  });
  await choose(page, 'slow.csv', 'Name,Category\nSlow Rider,W\n');
  await choose(page, 'fast.csv', 'Name,Category\nFast Rider,M\n');
  await expect(page.getByRole('heading', { name: 'fast.csv' })).toBeVisible();
  await page.evaluate(() => (window as unknown as { releaseFirst: () => Promise<void> }).releaseFirst());
  // Two animation frames let React render whatever the stale read would set.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('heading', { name: 'fast.csv' })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('Slow Rider');
});

test('choosing the same file again after fixing it refreshes the preview', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'riders.csv', 'Name,Category\nAna,\n');
  const oneProblem = page.getByRole('status');
  await expect(oneProblem).toHaveText('1 rider · 1 problem to fix');
  // One problem is still attention: the mark is the exclamation, not the check.
  await expect(oneProblem).toHaveAttribute('data-tone', 'attention');
  await expect(oneProblem.locator('svg.status-icon path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(page.getByLabel('Registration CSV')).toHaveValue('');
  await choose(page, 'riders.csv', 'Name,Category\nAna,W\n');
  await expect(page.getByRole('status')).toHaveText('1 rider · no problems found');
});

test('a new file replaces the previous preview or error', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'good.csv', 'Name,Category\nAna Rider,Women\n');
  await expect(page.getByRole('status')).toHaveText('1 rider · no problems found');

  await choose(page, 'broken.csv', 'Name,Category\nAna,"Women\n');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Error: Row 2 opens a quoted field that never closes. Check the file and export it again.',
  );
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('Ana Rider');

  await choose(page, 'fixed.csv', 'Name,Category\nBea Rider,Men\n');
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'fixed.csv' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('1 rider · no problems found');
  await expect(page.getByRole('main')).toContainText('Bea Rider');
  await expect(page.getByRole('main')).not.toContainText('never closes');
});

test('a row with the wrong number of columns is left out of the table', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'short.csv', 'Name,Category,Bib\nAna Rider,Women,11\nBea Rider,Men\n');
  await expect(page.getByRole('status')).toHaveText('1 rider · 1 problem to fix');
  await expect(page.getByRole('main').getByRole('listitem')).toHaveText(['Row 3 has 2 columns but the header has 3. It was left out.']);
  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText(['2', '11', 'Ana Rider', '—', 'Women', '—', '—', 'OK'].join(''));
  await expect(page.getByRole('main')).not.toContainText('Bea');
});

test('an empty file shows no riders and no error', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'empty.csv', '');
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'empty.csv' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('0 riders · no problems found');
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('row')).toHaveCount(1);
});

test('choosing a file keeps rider data in the browser until save @smoke', async ({ page }) => {
  const writes: string[] = [];
  const leaks: string[] = [];
  page.on('request', (request) => {
    const read = /\/rpc\/list_my_(import_events|staff_tools)$/.test(new URL(request.url()).pathname);
    if (!read && request.method() !== 'GET' && request.method() !== 'HEAD') writes.push(`${request.method()} ${request.url()}`);
    // Any method: rider data must not appear in a URL or a body.
    const sent = `${decodeURIComponent(request.url())} ${request.postData() ?? ''}`;
    if (sent.includes('Ana Rider') || sent.includes('Ana+Rider')) leaks.push(`${request.method()} ${request.url()}`);
  });
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await expect(page).toHaveTitle('Import riders · Race Results App');
  await expect(page.getByText('problems before anything is saved.')).toBeVisible();
  await expect(page.getByText('contact details are ignored.')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  // Opening the screen does not offer a save. Glossary notes close with a dialog form, which is not a save.
  await expect(page.getByRole('main').getByRole('button', { name: /save|upload|commit|import/i })).toHaveCount(0);
  await expect(page.locator('form:not([method="dialog"])')).toHaveCount(0);

  await choose(page, 'riders.csv', 'Name,Category,Bib\nAna Rider,Women,101\n');
  await expect(page.getByRole('status').filter({ hasText: '1 rider' })).toHaveText('1 rider · no problems found');
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(writes).toEqual([]);
  expect(leaks).toEqual([]);
});

test('a new choice clears the previous start list before the file finishes reading', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'first.csv', 'Name,Category\nFirst Rider,W\n');
  await expect(page.getByRole('heading', { name: 'first.csv' })).toBeVisible();
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      const read = original.call(this);
      return new Promise((resolve) => {
        (window as unknown as { releaseNext: () => Promise<void> }).releaseNext = async () => resolve(await read);
      });
    };
  });
  await choose(page, 'second.csv', 'Name,Category\nSecond Rider,M\n');
  await expect(page.getByRole('heading', { name: 'first.csv' })).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('First Rider');
  await page.evaluate(() => (window as unknown as { releaseNext: () => Promise<void> }).releaseNext());
  await expect(page.getByRole('heading', { name: 'second.csv' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Second Rider');
  await expect(page.getByRole('main')).not.toContainText('First Rider');
});

test('a slow failing read never replaces a later preview', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await page.evaluate(() => {
    const original = File.prototype.text;
    let first = true;
    File.prototype.text = function () {
      if (!first) return original.call(this);
      first = false;
      return new Promise((_resolve, reject) => {
        (window as unknown as { releaseFirst: () => void }).releaseFirst = () => {
          reject(new Error('Row 9 opens a quoted field that never closes. Check the file and export it again.'));
        };
      });
    };
  });
  await choose(page, 'slow.csv', 'Name,Category\nSlow Rider,W\n');
  await choose(page, 'fast.csv', 'Name,Category\nFast Rider,M\n');
  await expect(page.getByRole('heading', { name: 'fast.csv' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Fast Rider');
  await page.evaluate(() => (window as unknown as { releaseFirst: () => void }).releaseFirst());
  // Two animation frames let React render whatever the stale read would set.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('heading', { name: 'fast.csv' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Fast Rider');
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('Slow Rider');
  await expect(page.getByRole('main')).not.toContainText('Row 9');
});

test('a long value in a problem message wraps instead of widening the page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signInImportStaff(page);
  await page.goto('/admin/import');
  const licence = 'L'.repeat(120);
  await choose(page, 'long.csv', `Name,Category,License Number\nAna,W,${licence}\nBen,W,${licence}\n`);
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('repeats licence');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the file chooser stays hidden until sign-in is checked @smoke', async ({ page, browser, baseURL }) => {
  // Without the page script, sign-in cannot be checked.
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const frozen = await context.newPage();
  try {
    await frozen.goto('/admin/import');
    await expect(frozen.getByLabel('Registration CSV')).toHaveCount(0);
  } finally {
    await context.close();
  }
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await expect(page.getByLabel('Registration CSV')).toBeEnabled();
});

test('a file the browser cannot read as text shows a plain error and no preview', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await page.evaluate(() => {
    File.prototype.text = function () {
      return Promise.reject('not an Error');
    };
  });
  await choose(page, 'riders.csv', 'Name,Category\nAna,W\n');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Error: This file couldn’t be read as a CSV.');
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'riders.csv' })).toHaveCount(0);
});

test('every problem row says Fix and a good row between them stays OK', async ({ page }) => {
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(
    page,
    'mixed.csv',
    [
      'Name,Category,Bib,Date of Birth',
      ',Women,11,1990-04-02',
      'Bea Rider,Men,12,1985-11-30',
      'Cy Rider,Men,x7,1990-13-40',
    ].join('\n'),
  );

  await expect(page.getByRole('status')).toHaveText('3 riders · 3 problems to fix');
  await expect(page.getByRole('main').getByRole('listitem')).toHaveText([
    'Row 2 has no rider name.',
    'Row 4 has bib "x7"; use a whole number above 0.',
    "Row 4 has a birth year or date that can't be read.",
  ]);
  await expect(page.getByText('Rows match the spreadsheet; row 1 is the header.')).toBeVisible();

  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText(['2', '11', '—', '—', 'Women', '—', '1990', 'Fix'].join(''));
  await expect(rows.nth(1).getByRole('cell').last()).toHaveText('Fix');
  await expect(rows.nth(2)).toContainText(['3', '12', 'Bea Rider', '—', 'Men', '—', '1985', 'OK'].join(''));
  await expect(rows.nth(2).getByRole('cell').last()).toHaveText('OK');
  await expect(rows.nth(3)).toContainText(['4', '—', 'Cy Rider', '—', 'Men', '—', '—', 'Fix'].join(''));
  await expect(rows.nth(3).getByRole('cell').nth(1)).toHaveText('—');
  await expect(rows.nth(3).getByRole('cell').last()).toHaveText('Fix');

  const text = await page.getByRole('main').innerText();
  for (const secret of ['1990-04-02', '1985-11-30', '1990-13-40']) expect(text).not.toContain(secret);

  // The wider table layout is for a laptop; 24rem is the narrow stack.
  await expect.poll(() => page.getByRole('region', { name: /Start list preview/ }).evaluate((box) => box.clientWidth)).toBeGreaterThan(24 * 16);
});

test('a long file name wraps instead of widening a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signInImportStaff(page);
  await page.goto('/admin/import');
  const fileName = `${'registration-export-'.repeat(8)}riders.csv`;
  await choose(page, fileName, 'Name,Category\nAna Rider,Women\n');
  await expect(page.getByRole('heading', { name: fileName })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

async function signInImportStaff(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'fixture-organizer-token',
      refresh_token: 'fixture-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: '00000000-0000-4000-8000-000000000101', aud: 'authenticated' },
    }));
  });
}

const cleanExport = 'Name,Category,Bib,Email,Phone\nAna Rider,Women 1/2/3,101,ana@example.test,555-0101\n';

test('an organizer saves a clean preview to the chosen event and sees the counts @smoke', async ({ page }) => {
  await signInImportStaff(page);
  await page.setViewportSize({ width: 320, height: 720 });
  const target = '00000000-0000-4000-8000-000000000205';
  await page.route('**/rest/v1/rpc/list_my_import_events', (route) => route.fulfill({
    json: [{ event_id: target, event_name: 'Fixture Road Race', event_date: '2030-04-06' }],
  }));
  const savedRequests: unknown[] = [];
  await page.route('**/rest/v1/rpc/import_event_entries', async (route) => {
    expect(route.request().headers()['authorization']).toBe('Bearer fixture-organizer-token');
    savedRequests.push(route.request().postDataJSON());
    await route.fulfill({ json: { added: 1, updated: 0, unchanged: 0 } });
  });

  await page.goto('/admin/import');
  await choose(page, 'fictional.csv', cleanExport);
  const save = page.getByRole('button', { name: 'Save riders' });
  const selector = page.getByLabel('Event', { exact: true });
  await expect(save).toBeDisabled();
  expect(savedRequests).toHaveLength(0);
  await selector.selectOption({ label: 'Fixture Road Race · 2030-04-06' });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await save.click();

  const savedStatus = page.getByRole('status').filter({ hasText: 'Saved.' });
  await expect(savedStatus).toHaveText('Saved. 1 added, 0 updated, 0 unchanged.');
  await expect(savedStatus).toHaveAttribute('data-tone', 'done');
  await expect(savedStatus.locator('svg.status-icon')).toHaveAttribute('aria-hidden', 'true');
  await expect(savedStatus.locator('svg.status-icon path')).toHaveAttribute('d', 'M5 10.5l3.2 3.2L15 6.8');
  await expect(savedStatus).toHaveCSS('color', 'rgb(11, 92, 59)');
  await expect(savedStatus.locator('svg.status-icon')).toHaveCSS('background-color', 'rgb(227, 243, 234)');
  await expect(savedStatus.locator('svg.status-icon')).toHaveCSS('stroke', 'rgb(11, 92, 59)');
  await expect(savedStatus.locator('svg.status-icon')).toHaveCSS('fill', 'none');
  await expect(save).toBeDisabled();
  expect(savedRequests).toEqual([{
    target_event: target,
    rows: [{ row: 2, name: 'Ana Rider', category: 'Women 1/2/3', bib: 101, team: null, licence: null, birthYear: null }],
  }]);

  await choose(page, 'replacement.csv', cleanExport.replace('101', '102'));
  await expect(selector).toHaveValue('');
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(0);
  await selector.selectOption(target);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(savedRequests).toHaveLength(2);
  expect(savedRequests[1]).toMatchObject({ target_event: target, rows: [{ bib: 102 }] });
});

test('a signed-in timer can preview a file but has no events to save it to', async ({ page }) => {
  await signInImportStaff(page);
  await page.route('**/rest/v1/rpc/list_my_import_events', (route) => route.fulfill({ json: [] }));
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/import_event_entries')) writes.push(request.url());
  });
  await page.goto('/admin/import');
  await choose(page, 'fictional.csv', cleanExport);

  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByText('You need an organizer assignment to save riders to an event.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save riders' })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a registration save refusal leaves the preview available for correction', async ({ page }) => {
  await signInImportStaff(page);
  const target = '00000000-0000-4000-8000-000000000205';
  await page.route('**/rest/v1/rpc/list_my_import_events', (route) => route.fulfill({
    json: [{ event_id: target, event_name: 'Fixture Road Race', event_date: '2030-04-06' }],
  }));
  await page.route('**/rest/v1/rpc/import_event_entries', (route) => route.fulfill({
    status: 400, json: { code: '22023', message: 'Row 2: category "Women 1/2/3" is not set up for this event' },
  }));

  await page.goto('/admin/import');
  await choose(page, 'fictional.csv', cleanExport);
  await page.getByLabel('Event', { exact: true }).selectOption(target);
  await page.getByRole('button', { name: 'Save riders' }).click();

  await expect(page.getByRole('form', { name: 'Save registration import' }).getByRole('alert')).toContainText('Row 2: category');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save riders' })).toBeEnabled();
  await expect(page.getByLabel('Registration CSV')).toBeEnabled();
});

test('a save still in flight cannot mark the next file as saved', async ({ page }) => {
  await signInImportStaff(page);
  const target = '00000000-0000-4000-8000-000000000205';
  await page.route('**/rest/v1/rpc/list_my_import_events', (route) => route.fulfill({
    json: [{ event_id: target, event_name: 'Fixture Road Race', event_date: '2030-04-06' }],
  }));
  const releases: Array<() => void> = [];
  const savedRequests: unknown[] = [];
  let finished = 0;
  await page.route('**/rest/v1/rpc/import_event_entries', async (route) => {
    savedRequests.push(route.request().postDataJSON());
    const index = savedRequests.length - 1;
    try {
      await new Promise<void>((resolve) => {
        releases[index] = resolve;
      });
      await route.fulfill({ json: { added: index === 0 ? 4 : 1, updated: 0, unchanged: 0 } });
    } finally {
      finished += 1;
    }
  });

  await page.goto('/admin/import');
  await choose(page, 'first.csv', cleanExport);
  const selector = page.getByLabel('Event', { exact: true });
  await selector.selectOption(target);
  await page.getByRole('button', { name: 'Save riders' }).click();
  await expect.poll(() => releases.length).toBe(1);
  await expect(page.getByRole('button', { name: 'Saving riders…' })).toBeVisible();
  await expect(page.getByLabel('Registration CSV')).toBeDisabled();

  // The chooser is disabled while that save is in flight, so set the next file directly.
  await page.getByLabel('Registration CSV').evaluate((input, file) => {
    const list = new DataTransfer();
    list.items.add(new File([file.text], file.name, { type: 'text/csv' }));
    const control = input as HTMLInputElement;
    control.files = list.files;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }, { name: 'replacement.csv', text: cleanExport.replace('101', '102') });

  await expect(page.getByRole('heading', { name: 'replacement.csv' })).toBeVisible();
  await expect(page.getByRole('row').nth(1)).toContainText('102');
  await expect(selector).toHaveValue('');
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(0);
  await selector.selectOption(target);
  await page.getByRole('button', { name: 'Save riders' }).click();
  await expect.poll(() => releases.length).toBe(2);
  await expect(page.getByRole('button', { name: 'Saving riders…' })).toBeVisible();

  releases[0]();
  await expect.poll(() => finished).toBe(1);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('heading', { name: 'replacement.csv' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('4 added');
  await expect(page.getByRole('button', { name: 'Saving riders…' })).toBeVisible();
  await expect(page.getByLabel('Registration CSV')).toBeDisabled();

  releases[1]();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveText('Saved. 1 added, 0 updated, 0 unchanged.');
  await expect(page.getByLabel('Registration CSV')).toBeEnabled();
  expect(savedRequests[0]).toMatchObject({ target_event: target, rows: [{ bib: 101 }] });
  expect(savedRequests[1]).toEqual({
    target_event: target,
    rows: [{ row: 2, name: 'Ana Rider', category: 'Women 1/2/3', bib: 102, team: null, licence: null, birthYear: null }],
  });
});

test('the preview summary pairs an icon and words with its tone, and the row hint stays readable on a phone @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signInImportStaff(page);
  await page.goto('/admin/import');
  await choose(page, 'fixture-export.csv', bikeRegExport);
  // Only the preview summary: a sign-in check can show its own status line at the same time.
  const summary = page.getByRole('status').filter({ hasText: /riders? · / });
  await expect(summary).toHaveText('3 riders · 3 problems to fix');
  await expect(summary).toHaveAttribute('data-tone', 'attention');
  await expect(summary.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expect(summary.locator('svg.status-icon path')).toHaveAttribute('d', 'M10 5.5v5.5M10 14.2v.3');
  await expect(summary).toHaveCSS('color', 'rgb(138, 59, 0)');
  await expect(summary).toHaveCSS('font-weight', '600');
  await expect(summary.locator('svg.status-icon')).toHaveCSS('background-color', 'rgb(253, 240, 220)');
  // The mark is stroked in the same colour as the words. A wash with no stroke would still pass the checks above.
  await expect(summary.locator('svg.status-icon')).toHaveCSS('stroke', 'rgb(138, 59, 0)');
  await expect(summary.locator('svg.status-icon')).toHaveCSS('fill', 'none');
  await expect(summary.locator('svg.status-icon')).toHaveCSS('width', '24px');
  await expect(summary.locator('svg.status-icon')).toHaveCSS('height', '24px');

  // The hint sits outside the sideways-scrolling table, so scrolling the table cannot cut it off.
  const hint = page.getByText('Rows match the spreadsheet; row 1 is the header.');
  const scroller = page.getByRole('region', { name: /Start list preview/ });
  await expect(scroller.locator('#preview-rows-hint')).toHaveCount(0);
  await expect(hint).toHaveAttribute('id', 'preview-rows-hint');
  // Bring it into view vertically first; a sideways cut would still fail the full-ratio check.
  await hint.scrollIntoViewIfNeeded();
  await expect(hint).toBeInViewport({ ratio: 1 });
  const hintBeforeScroll = await hint.boundingBox();
  await scroller.focus();
  for (let press = 0; press < 12; press += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(() => scroller.evaluate((box) => box.scrollLeft)).toBeGreaterThan(0);
  // Bring it into view vertically first; a sideways cut would still fail the full-ratio check.
  await hint.scrollIntoViewIfNeeded();
  await expect(hint).toBeInViewport({ ratio: 1 });
  const hintAfterScroll = await hint.boundingBox();
  expect(hintAfterScroll?.x).toBeCloseTo(hintBeforeScroll?.x ?? NaN, 0);
  await expect(page.getByRole('table', { name: 'Start list' })).toHaveAccessibleDescription('Rows match the spreadsheet; row 1 is the header.');

  await choose(page, 'clean.csv', [
    'First Name,Last Name,Category Entered,Bib',
    'Ana,Rider,Women,101',
  ].join('\n'));
  await expect(summary).toHaveText('1 rider · no problems found');
  await expect(summary).toHaveAttribute('data-tone', 'done');
  await expect(summary.locator('svg.status-icon path')).toHaveAttribute('d', 'M5 10.5l3.2 3.2L15 6.8');
  await expect(summary).toHaveCSS('color', 'rgb(11, 92, 59)');
  await expect(summary.locator('svg.status-icon')).toHaveCSS('background-color', 'rgb(227, 243, 234)');
  await expect(summary.locator('svg.status-icon')).toHaveCSS('stroke', 'rgb(11, 92, 59)');
});

test('a signed-out visitor sees a sign-in link and no file chooser on the import screen @smoke', async ({ page }) => {
  await page.goto('/admin/import');
  await expect(page.getByRole('heading', { level: 1, name: 'Import riders' })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
  await expect(main).toContainText('Sign in to import riders.');
  await expect(page.getByLabel('Registration CSV')).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('the import screen shows no file chooser while sign-in is still being checked', async ({ page }) => {
  // An expired stored session makes the app refresh it before it knows who is signed in.
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-expired-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1_000) - 60,
    user: { id: '00000000-0000-4000-8000-000000000102', aud: 'authenticated' },
  })));
  let requested = false;
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route('**/auth/v1/token**', async (route) => {
    requested = true;
    await held;
    await route.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } });
  });
  await page.goto('/admin/import');
  await expect.poll(() => requested).toBe(true);
  const main = page.getByRole('main');
  await expect(main.getByRole('status')).toHaveText('Checking sign-in…');
  await expect(page.getByLabel('Registration CSV')).toHaveCount(0);
  answer();
  await expect(main.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByLabel('Registration CSV')).toHaveCount(0);
});
