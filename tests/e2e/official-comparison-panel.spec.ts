// @covers src/shared/import/csv.ts
// @covers src/app/time/**/review/official-results-panel.tsx
// @covers src/app/time/**/review/freeze-panel.tsx
import { expect, test } from '@playwright/test';

test('an official previews tab-separated results and retries the same comparison load', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{ discipline: 'criterium', gun_time_ms: 1000, lap_confirmation: 'current',
      device_evidence: [], wave_bibs: [101, 102], crossings: [] }],
  }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({
    json: new URL(route.request().url()).searchParams.has('snapshot')
      ? { status: 'replayed', results: [], snapshotSeq: 1 }
      : { status: 'preview', results: [], readiness: { freezeBlockers: ['rider_results'] }, snapshotSeq: 1 },
  }));
  const loadIds: string[] = [];
  await page.route('**/api/waves/fixture-wave/official-results', (route) => {
    const input = route.request().postDataJSON();
    expect(input.snapshotSeq).toBe(1);
    expect(input.rows).toMatchObject([
      { bib: 101, status: 'OK', place: 1, elapsed_ms: 2000, finish: 'solo' },
      { bib: 102, status: 'DNF', place: null, elapsed_ms: null },
    ]);
    loadIds.push(input.loadId);
    if (loadIds.length === 1) return route.abort('connectionreset');
    return route.fulfill({ status: 201, json: { status: 'compared', report: {
      verdict: 'FAIL', differences: [{ bib: 102, field: 'status', shadow: 'OK', official: 'DNF' }],
    } } });
  });

  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Review results' }).click();
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  const input = page.getByLabel('Official results for snapshot 1');
  await input.fill('101\tOK\t1\t0\t2000\tsolo\n101\tDNF');
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await expect(page.getByText('Row 2. Enter a unique bib.')).toBeVisible();
  await input.fill('101\tOK\t1\t0\t2000\tsolo\n102\tDNF');
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  const preview = page.getByRole('list', { name: 'Official rows to compare' }).getByRole('listitem');
  await expect(preview).toHaveText(['Bib 101 · OK · Place 1 · Laps down 0 · Elapsed 2000 ms · Solo finish', 'Bib 102 · DNF']);

  const load = page.getByRole('button', { name: 'Load and compare' });
  await load.click();
  await expect(page.getByText('Couldn’t confirm the comparison. Retry with the same reviewed rows.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await load.click();
  await expect(page.getByRole('heading', { name: 'Verdict FAIL' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Differences' })).toContainText('Bib 102');
  expect(loadIds).toHaveLength(2);
  expect(loadIds[0]).toMatch(/^[0-9a-f-]{36}$/i);
  expect(loadIds[0]).toBe(loadIds[1]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

async function openSnapshot(page: import('@playwright/test').Page) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{ discipline: 'criterium', gun_time_ms: 1000, lap_confirmation: 'current',
      device_evidence: [], wave_bibs: [101, 102], crossings: [] }],
  }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.fulfill({
    json: new URL(route.request().url()).searchParams.has('snapshot')
      ? { status: 'replayed', results: [], snapshotSeq: 1 }
      : { status: 'preview', results: [], readiness: { freezeBlockers: ['rider_results'] }, snapshotSeq: 1 },
  }));
  await page.goto('/time/fixture-wave/review');
  await page.getByRole('button', { name: 'Review results' }).click();
  await expect(page.getByRole('heading', { name: 'Compare official results' })).toBeHidden();
  await page.getByRole('button', { name: 'Open snapshot 1' }).click();
  return page.getByLabel('Official results for snapshot 1');
}

test('@smoke an opened snapshot shows a refused comparison verdict with counts and explained differences', async ({ page }) => {
  await page.route('**/api/waves/fixture-wave/official-results', (route) => route.fulfill({ status: 201, json: {
    status: 'compared', report: {
      verdict: 'REFUSED', reason: 'finish-coverage',
      counts: { capturedFinishers: 1, officialFinishers: 2, uncertainRows: 0 },
      explained: [{ bib: 101, field: 'place', reason: 'Protest correction' }],
    },
  } }));
  const input = await openSnapshot(page);
  await expect(page.getByRole('heading', { name: 'Compare official results' })).toBeVisible();

  await input.fill('101\tOK\t1\t\t\tbunch\t1500\tyes\n102\tOK\t2');
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await expect(page.getByRole('list', { name: 'Official rows to compare' }).getByRole('listitem')).toHaveText([
    'Bib 101 · OK · Place 1 · Bunch finish · Group elapsed 1500 ms · Place corrected after protest',
    'Bib 102 · OK · Place 2',
  ]);
  await page.getByRole('button', { name: 'Load and compare' }).click();
  await expect(page.getByRole('heading', { name: 'Verdict REFUSED' })).toBeVisible();
  await expect(page.getByText('The wave did not meet the finish coverage or uncertainty threshold.')).toBeVisible();
  await expect(page.getByText('1 of 2 official finishers captured')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Explained differences' })).toHaveText('Bib 101 · Protest correction');
  await expect(page.getByRole('button', { name: 'Load and compare' })).toBeHidden();

  await input.fill('101\tOK');
  await expect(page.getByRole('heading', { name: /Verdict/ })).toBeHidden();
});

test('an official sees row errors for bad statuses, finishes, protest flags and numbers', async ({ page }) => {
  const input = await openSnapshot(page);
  const preview = page.getByRole('button', { name: 'Preview official rows' });
  const cases: [string, string][] = [
    ['', 'Enter at least one official row.'],
    ['101\tFINISHED', 'Row 1. Check the columns and status.'],
    ['101\tOK\n102\tOK\t1\t0\t2000\tsprint', 'Row 2. Enter solo or bunch for finish.'],
    ['101\tOK\t1\t0\t2000\tsolo\t\tno', 'Row 1. Enter yes for an official protest correction.'],
    ['101\tOK\t1.5', 'Row 1. Enter whole numbers in the numeric columns.'],
    ['101\tOK\t0', 'Row 1. Enter whole numbers in the numeric columns.'],
    ['101\tOK\t1\t0\t2000\tsolo\t\tyes\textra', 'Row 1. Check the columns and status.'],
  ];
  for (const [rows, error] of cases) {
    await input.fill(rows);
    await preview.click();
    await expect(page.getByText(error)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Official rows to compare' })).toBeHidden();
  }
});

test('editing reviewed rows starts a new load and a rejected load explains what to check', async ({ page }) => {
  const loads: { loadId: string; rows: { bib: number }[] }[] = [];
  await page.route('**/api/waves/fixture-wave/official-results', (route) => {
    loads.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { status: 'rejected' } });
  });
  const input = await openSnapshot(page);
  await input.fill('101\tOK\t1');
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await page.getByRole('button', { name: 'Load and compare' }).click();
  await expect(page.getByText('Couldn’t compare these rows. Check the selected snapshot and the official results.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Verdict/ })).toBeHidden();

  await input.fill('101\tOK\t1\n102\tDNS');
  await expect(page.getByRole('button', { name: 'Load and compare' })).toBeHidden();
  await page.getByRole('button', { name: 'Preview official rows' }).click();
  await page.getByRole('button', { name: 'Load and compare' }).click();
  await expect.poll(() => loads.length).toBe(2);
  expect(loads[1].rows.map((row) => row.bib)).toEqual([101, 102]);
  expect(loads[1].loadId).not.toBe(loads[0].loadId);
});

test('@smoke an official maps CSV columns and submits only the previewed scoring fields', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route('**/api/waves/fixture-wave/official-results', (route) => {
    expect(route.request().postDataJSON().rows).toEqual([
      { bib: 101, status: 'OK', place: 1, laps_down: null, elapsed_ms: 2000, finish: 'solo',
        group_elapsed_ms: null, place_changed_after_protest: false },
      { bib: 102, status: 'DNF', place: null, laps_down: null, elapsed_ms: null, finish: null,
        group_elapsed_ms: null, place_changed_after_protest: false },
    ]);
    return route.fulfill({ status: 201, json: { status: 'compared', report: { verdict: 'PASS' } } });
  });
  await openSnapshot(page);
  const file = page.getByLabel('Official results CSV');
  await file.setInputFiles({
    name: 'official.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('\uFEFFRider,Status,Number,Place,Elapsed ms,Finish\r\n"Fixture, Alex",OK,101,1,2000,solo\r\nSam,DNF,102,,,\r\n'),
  });
  const preview = page.getByRole('button', { name: 'Preview official rows' });
  await preview.click();
  await expect(page.getByText('Choose columns for bib and status.')).toBeVisible();
  await page.getByLabel('Bib', { exact: true }).selectOption({ label: 'Number (column 3)' });
  await preview.click();
  await expect(page.getByRole('list', { name: 'Official rows to compare' })).toContainText('Bib 101');
  await expect(page.getByText('Fixture, Alex')).toHaveCount(0);
  await page.getByLabel('Place', { exact: true }).selectOption('');
  await expect(page.getByRole('button', { name: 'Load and compare' })).toBeHidden();
  await page.getByLabel('Place', { exact: true }).selectOption('3');
  await preview.click();
  await page.getByRole('button', { name: 'Load and compare' }).click();
  await expect(page.getByRole('heading', { name: 'Verdict PASS' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Remove CSV' }).click();
  await expect(page.getByLabel('Official results for snapshot 1')).toBeVisible();
});

test('an official sees CSV file and column-mapping errors with spreadsheet row numbers', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route('**/api/waves/fixture-wave/official-results', (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { status: 'compared', report: { verdict: 'PASS' } } });
  });
  const textarea = await openSnapshot(page);
  const file = page.getByLabel('Official results CSV');
  const preview = page.getByRole('button', { name: 'Preview official rows' });
  const rows = page.getByRole('list', { name: 'Official rows to compare' });
  const choose = (text: string) => file.setInputFiles({ name: 'official.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });

  await choose('Bib,Status\r\n');
  await expect(page.getByText('Choose a CSV with a header and at least one result row.')).toBeVisible();
  await expect(textarea).toBeVisible();

  await choose('Bib,Status\n"101,OK\n102,OK\n');
  await expect(page.getByText('Row 2 opens a quoted field that never closes. Check the file and export it again.')).toBeVisible();
  await expect(page.getByLabel('Bib', { exact: true })).toBeHidden();

  await choose('Bib,Bib,Status\n101,101,OK\n');
  await expect(page.getByLabel('Bib', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('2');
  await preview.click();
  await expect(page.getByText('Choose columns for bib and status.')).toBeVisible();

  await choose('Bib,Status,Place\n101,OK,1\n\n102,FINISHED,2\n');
  await expect(page.getByLabel('Place', { exact: true })).toHaveValue('2');
  await expect(textarea).toBeHidden();
  await preview.click();
  await expect(page.getByText('Row 4. Check the columns and status.')).toBeVisible();
  await expect(rows).toBeHidden();

  await choose('Bib,Status,Place\n101,OK,1\n102,DNF\n');
  await preview.click();
  await expect(page.getByText('Row 3. Check the number of CSV fields.')).toBeVisible();

  await choose('Bib,Status,Place\n101,OK,1\n102,DNF,\n');
  await page.getByLabel('Place', { exact: true }).selectOption({ label: 'Bib (column 1)' });
  await preview.click();
  await expect(page.getByText('Use each CSV column for only one field.')).toBeVisible();
  await page.getByLabel('Place', { exact: true }).selectOption({ label: 'Place (column 3)' });
  await preview.click();
  await expect(rows.getByRole('listitem')).toHaveText(['Bib 101 · OK · Place 1', 'Bib 102 · DNF']);

  await page.getByRole('button', { name: 'Remove CSV' }).click();
  await expect(rows).toBeHidden();
  await expect(page.getByRole('button', { name: 'Load and compare' })).toBeHidden();
  await expect(file).toBeFocused();
  await expect(file).toHaveValue('');
  await expect(textarea).toBeVisible();
  expect(posts).toHaveLength(0);
});
