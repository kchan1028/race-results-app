// @covers src/shared/results/signed-off.ts
// @covers src/app/time/**/review/**
// @covers src/app/admin/events/visibility/**
import { expect, test, type Page } from '@playwright/test';
import { signInWithStaffTabs } from './staff-session-fixture';
import { openReviewFolds } from './wave-review-folds';

const refusal = { status: 400, json: { code: 'P0017', message: 'refused' } };
const locked = 'An official signed off these results, so they’re locked. An official can reopen them under Results sign-off.';

async function openReview(page: Page) {
  await signInWithStaffTabs(page);
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({ json: [{
    discipline: 'road', gun_time_ms: 1_000, device_evidence: [], wave_bibs: [101],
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

test('approving signed results says they are locked', async ({ page }) => {
  await openReview(page);
  await page.getByRole('button', { name: 'Approve results' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve results' }).click();
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText('It may have been saved')).toHaveCount(0);
});

test('removing a crossing from signed results says they are locked', async ({ page }) => {
  await openReview(page);
  await page.route('**/rest/v1/rpc/remove_official_crossing', (route) => route.fulfill(refusal));
  await openReviewFolds(page);
  await page.getByText('Remove a crossing', { exact: true }).click();
  await page.getByLabel('Crossing to remove').selectOption('finish');
  await page.getByLabel('Reason for removal').fill('Wrong rider');
  await page.getByRole('button', { name: 'Remove from scoring' }).click();
  await expect(page.getByText(locked)).toBeVisible();
});

test('withdrawing signed results says they are locked', async ({ page }) => {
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
});
