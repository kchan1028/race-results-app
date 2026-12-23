// @covers src/app/time/**/review/bib-correction-form.tsx
// @covers src/app/time/**/review/wave-review.module.css
// @covers supabase/migrations/20261205125000_correct_measured_bib.sql
import { expect, test } from '@playwright/test';
import { openReviewFolds } from './wave-review-folds';

test('an official assigns a measured crossing to the right bib without changing its time @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-access-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-official', aud: 'authenticated' },
  })));
  const waveId = 'fixture-bib-wave';
  const crossing = {
    race_id: waveId, crossing_id: 'fixture-measured', version: 1, bib: null as number | null,
    state: 'accepted', deleted: false, captured_at_ms: 3080, crossed_at_ms: 3000, insert_before_crossing_id: null,
  };
  const writes: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/load_official_wave_review', (route) => route.fulfill({
    json: [{ discipline: 'criterium', gun_time_ms: 1000, lap_confirmation: 'current', device_evidence: [],
      wave_bibs: [101], crossings: [crossing] }],
  }));
  await page.route('**/rest/v1/rpc/correct_measured_bib', (route) => {
    const write = route.request().postDataJSON();
    writes.push(write);
    crossing.bib = write.corrected_bib;
    crossing.version = 2;
    return writes.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: write.write_id });
  });

  await page.goto(`/time/${waveId}/review`);
  await openReviewFolds(page);
  await expect(page.getByText('1 crossing to fix')).toBeVisible();
  const summary = page.getByText('Correct a measured bib', { exact: true });
  // A drawn chevron replaces the browser's disclosure triangle and turns over when the section opens.
  const chevron = () => summary.evaluate((node) => getComputedStyle(node, '::after').transform);
  const angle = (transform: string) => {
    const values = transform.match(/matrix\(([^)]+)\)/);
    if (!values) return null;
    const [a, b] = values[1].split(',').map((part) => Number(part));
    return Math.round((Math.atan2(b, a) * 180) / Math.PI);
  };
  await expect(summary).toHaveCSS('font-weight', '700');
  expect(await summary.evaluate((node) => getComputedStyle(node).listStyleType)).toBe('none');
  const drawn = await summary.evaluate((node) => {
    const style = getComputedStyle(node, '::after');
    const fontSize = parseFloat(getComputedStyle(node).fontSize);
    return {
      square: style.width === style.height && Math.abs(parseFloat(style.width) - fontSize * 0.5) < 0.5,
      borderRightWidth: style.borderRightWidth,
      borderBottomWidth: style.borderBottomWidth,
      borderRightStyle: style.borderRightStyle,
      borderBottomStyle: style.borderBottomStyle,
    };
  });
  expect(drawn).toEqual({
    square: true,
    borderRightWidth: '2px',
    borderBottomWidth: '2px',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
  });
  const closed = await chevron();
  await summary.click();
  expect(await chevron()).not.toBe(closed);
  expect(angle(closed)).toBe(45);
  expect(angle(await chevron())).toBe(-135);
  const form = page.getByRole('form', { name: 'Correct a measured bib' });
  await form.getByLabel('Measured crossing').selectOption({ label: 'Crossing 1 · Unknown rider · 2.000 s' });
  await form.getByLabel('Corrected bib').fill('101');
  await form.getByLabel('Correction evidence').selectOption('video');
  await form.getByRole('button', { name: 'Save corrected bib' }).click();
  await expect(page.getByText('Couldn’t confirm the correction. Retry with the same details.')).toBeVisible();
  await form.getByRole('button', { name: 'Save corrected bib' }).click();
  await expect(page.getByText('Measured crossing saved for bib 101.')).toBeVisible();
  await expect(page.getByText('0 crossings to fix')).toBeVisible();
  await expect(form.getByLabel('Measured crossing').getByRole('option', { name: 'Crossing 1 · Bib 101 · 2.000 s' })).toHaveCount(1);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toMatchObject({
    wave_id: waveId, measured_crossing: crossing.crossing_id, expected_version: 1, corrected_bib: 101, evidence: 'video',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
