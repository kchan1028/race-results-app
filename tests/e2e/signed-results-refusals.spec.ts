// @covers src/shared/results/signed-off.ts
// @covers src/app/time/**/review/**
// @covers src/app/admin/events/visibility/**
// @covers src/app/admin/import/**
import { expect, test, type Page } from '@playwright/test';
import { signInWithStaffTabs } from './staff-session-fixture';
import { openReviewFolds } from './wave-review-folds';

const refusal = { status: 400, json: { code: 'P0017', message: 'refused' } };
const locked = 'An official signed off these results, so they’re locked. An official can reopen them under Results sign-off.';

async function openReview(page: Page) {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({ json: [{
    discipline: 'road', gun_time_ms: 1_000, device_evidence: [], wave_bibs: [101, 102],
    gun_time_context: { version: 1, source: 'radio', timezone: 'UTC', event_date: '2030-04-06', locked: false },
    crossings: [{ race_id: 'fixture-wave', crossing_id: 'finish', version: 1, bib: 101, crossed_at_ms: 5_000, captured_at_ms: 5_000,
      unresolved_sprint: false, state: 'accepted', deleted: false, insert_before_crossing_id: null }],
  }] }));
  await page.route('**/api/waves/fixture-wave/freeze*', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { status: 'signed-off' } })
    : route.fulfill({ json: { status: 'preview', reviewState: { gunTimeVersion: 1, crossingVersions: 1 }, revision: 'a'.repeat(64),
      results: [{ bib: 101, place: 1, status: 'OK', elapsedMs: 4_000 }], lapRulings: [], snapshotSeq: 1, readiness: { freezeBlockers: [] } } }));
  await page.goto('/time/fixture-wave/review');
  await expect(page.getByRole('list', { name: 'Results to approve' })).toBeVisible();
}

test('approving signed results says they are locked @smoke', async ({ page }) => {
  await openReview(page);
  await page.getByRole('button', { name: 'Approve results' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve results' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('It may have been saved')).toHaveCount(0);
});

test('removing a crossing from signed results says they are locked @smoke', async ({ page }) => {
  await openReview(page);
  await page.route('**/rest/v1/rpc/remove_official_crossing', (route) => route.fulfill(refusal));
  await openReviewFolds(page);
  await page.getByText('Remove a crossing', { exact: true }).click();
  await page.getByLabel('Crossing to remove').selectOption('finish');
  await page.getByLabel('Reason for removal').fill('Wrong rider');
  await page.getByRole('button', { name: 'Remove from scoring' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('Couldn’t confirm removal. Retry with the same details.')).toHaveCount(0);
});

test('withdrawing signed results says they are locked @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/list_my_event_publication', (route) => route.fulfill({ json: [{
    event_id: 'fixture-event', event_name: 'Fixture Road Race', event_date: '2030-04-06', public_visibility: true, published: true,
    waves: [{ id: 'fixture-wave', name: 'Open wave', latest_snapshot_seq: 2, published_snapshot_seq: 2 }],
  }] }));
  await page.route('**/rest/v1/rpc/set_wave_publication', (route) => route.fulfill(refusal));
  await page.goto('/admin/events/visibility');
  await page.getByRole('button', { name: 'Withdraw results' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('Released snapshot 2')).toBeVisible();
  await expect(page.getByText('Couldn’t save the results setting. Try again.')).toHaveCount(0);
});

test('saving a gun time on signed results says they are locked', async ({ page }) => {
  await openReview(page);
  await page.route('**/rest/v1/rpc/record_race_start', (route) => route.fulfill(refusal));
  const section = page.getByRole('region', { name: 'Gun time' });
  await section.getByLabel('Actual start').fill('2030-04-06T09:00:00.000');
  await section.getByLabel('Start source').selectOption('radio');
  await section.getByRole('button', { name: 'Save gun time' }).click();
  await expect(section.getByRole('status')).toHaveText(locked);
  await expect(page.getByText('Couldn’t confirm the save. Retry with the same time and source.')).toHaveCount(0);
  await expect(page.getByText('Gun time saved.')).toHaveCount(0);
});

test('correcting a bib on signed results says they are locked', async ({ page }) => {
  await openReview(page);
  await page.route('**/rest/v1/rpc/correct_measured_bib', (route) => route.fulfill(refusal));
  await openReviewFolds(page);
  await page.getByText('Correct a measured bib', { exact: true }).click();
  const form = page.getByRole('form', { name: 'Correct a measured bib' });
  await form.getByLabel('Measured crossing').selectOption('finish');
  await form.getByLabel('Corrected bib').fill('102');
  await form.getByLabel('Correction evidence').selectOption('video');
  await form.getByRole('button', { name: 'Save corrected bib' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('Couldn’t confirm the correction. Retry with the same details.')).toHaveCount(0);
  await expect(page.getByText('Measured crossing saved for bib 102.')).toHaveCount(0);
});

test('placing a rider on signed results says they are locked', async ({ page }) => {
  await openReview(page);
  await page.route('**/rest/v1/rpc/record_unmeasured_place', (route) => route.fulfill(refusal));
  await openReviewFolds(page);
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Save placement' }) });
  await form.getByLabel('Rider bib').fill('102');
  await form.getByLabel('Place before').selectOption('finish');
  await form.getByLabel('Evidence', { exact: true }).selectOption('video');
  await form.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('Couldn’t confirm the placement. Reload if the crossing list has changed.')).toHaveCount(0);
  await expect(page.getByText('Bib 102 placed without a measured time.')).toHaveCount(0);
});

test('recording a ruling on signed results says they are locked', async ({ page }) => {
  await openReview(page);
  await page.route('**/rest/v1/rpc/list_wave_entry_rulings', (route) => route.fulfill({ json: [{
    entry_id: 'entry-102', bib: 102, version: 0, kind: null, source: null,
    laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: null,
  }] }));
  await page.route('**/rest/v1/rpc/record_entry_ruling', (route) => route.fulfill(refusal));
  await openReviewFolds(page);
  await page.getByText('Rider rulings', { exact: true }).click();
  await page.getByLabel('Rider bib for ruling').selectOption('entry-102');
  const form = page.getByRole('form', { name: 'Ruling for bib 102' });
  await form.getByLabel('Ruling', { exact: true }).selectOption('dnf');
  await form.getByLabel('Ruling source').selectOption('judge');
  await form.getByRole('button', { name: 'Save ruling' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('Couldn’t confirm the save. Try again with the same details.')).toHaveCount(0);
  await expect(page.getByText('Ruling saved for bib 102.')).toHaveCount(0);
});

test('saving riders into a signed event says the results are locked', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/list_my_import_events', (route) => route.fulfill({ json: [{
    event_id: 'fixture-event', event_name: 'Fixture Road Race', event_date: '2030-04-06',
  }] }));
  await page.route('**/rest/v1/rpc/import_event_entries', (route) => route.fulfill(refusal));
  await page.goto('/admin/import');
  await page.getByLabel('Registration CSV').setInputFiles({
    name: 'fictional.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Name,Category,Bib,Email,Phone\nAna Rider,Women 1/2/3,101,ana@example.test,555-0101\n'),
  });
  await page.getByLabel('Event', { exact: true }).selectOption('fixture-event');
  await page.getByRole('button', { name: 'Save riders' }).click();
  await expect(page.getByRole('form', { name: 'Save registration import' }).getByRole('alert')).toContainText(locked);
  await expect(page.getByText('We couldn’t confirm the import. Check your connection and try again.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save riders' })).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(0);
});
