// @covers src/app/admin/import/**
import { expect, test, type Page } from '@playwright/test';

// All riders, licences and contact details below are fictional.
const bikeRegExport = [
  'First Name,Last Name,Email,Phone,Team,Category Entered,Bib,License Number,Date of Birth,Emergency Contact',
  'Ana,Rider,ana@example.test,555-0101,"Fixture Team, East",Women 1/2/3,101,F100001,1990-04-02,Pat 555-0199',
  'Ben,Rider,ben@example.test,555-0102,,Men 4/5,102,,1985-11-30,',
  'Cy,Rider,cy@example.test,555-0103,Fixture Team,,102,F100001,1991-06-07,Sam',
].join('\n') + '\n';

async function choose(page: Page, name: string, text: string) {
  await page.getByLabel('Registration CSV').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
}

test('a promoter previews a registration CSV with problems marked and no contact details @smoke', async ({ page }) => {
  await page.goto('/admin/import');
  await expect(page.getByRole('heading', { level: 1, name: 'Import riders' })).toBeVisible();
  await choose(page, 'fixture-export.csv', bikeRegExport);

  await expect(page.getByRole('heading', { name: 'fixture-export.csv' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('3 riders · 3 problems to fix');
  await expect(page.getByRole('listitem')).toHaveText([
    'Row 4 has no category.',
    'Row 4 repeats bib 102 from row 3.',
    'Row 4 repeats licence F100001 from row 2.',
  ]);

  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText(['2', '101', 'Ana Rider', 'Fixture Team, East', 'Women 1/2/3', 'F100001', '1990', 'OK'].join(''));
  await expect(rows.nth(3).getByRole('cell').last()).toHaveText('Fix');

  const text = await page.getByRole('main').innerText();
  for (const secret of ['example.test', '555-01', 'Pat', 'Sam', '1990-04-02']) expect(text).not.toContain(secret);
});

test('a malformed or ambiguous file shows what to fix and no preview', async ({ page }) => {
  await page.goto('/admin/import');
  await choose(page, 'broken.csv', 'Name,Category\nAna,"Women\n');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Row 2 opens a quoted field that never closes');
  await expect(page.getByRole('table')).toHaveCount(0);

  await choose(page, 'twice.csv', 'Name,Bib,bib\nAna,1,2\n');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('more than one "Bib" column');
});

test('the import screen fits a 320 px phone; the table scrolls inside its own box', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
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
  await page.goto('/admin/import');
  await choose(page, 'riders.csv', 'Name,Category\nAna,\n');
  await expect(page.getByRole('status')).toHaveText('1 rider · 1 problem to fix');
  await expect(page.getByLabel('Registration CSV')).toHaveValue('');
  await choose(page, 'riders.csv', 'Name,Category\nAna,W\n');
  await expect(page.getByRole('status')).toHaveText('1 rider · no problems found');
});
