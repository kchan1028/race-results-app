// @covers src/shared/results/change-text.ts
import { expect, test } from '@playwright/test';
import { describeChange, type ResultChange } from '../../src/shared/results/change-text';

const clock = (ms: number) => `${ms} ms`;

function sentence(action: string, before: ResultChange['before'], after: ResultChange['after']) {
  return describeChange({
    id: 1, atMs: 0, action, reason: null, mine: false, byAccount: true, before, after,
  }, clock);
}

const entry = { bib: 7, race_id: 'a', category_id: 'c', rider_id: 'r', team: 'Fixture' };

test('log sentences name a source-only change and the remaining change kinds @smoke', () => {
  expect(sentence('approved', { snapshot: 2 }, { snapshot: 2 })).toBe('Snapshot 2 approved');
  expect(sentence('gun_time', null, { gun_ms: 1500 })).toBe('Gun time set to 1500 ms');
  expect(sentence('gun_time', null, { gun_ms: null })).toBe('Gun time set to no measured time');
  expect(sentence('gun_time', { gun_ms: 1000 }, { gun_ms: null })).toBe('Gun time changed from 1000 ms to no measured time');
  expect(sentence('gun_time', { gun_ms: 1000, source: 'photo' }, { gun_ms: 1000, source: 'judge' }))
    .toBe('Gun time 1000 ms, source changed from photo to the judge');
  expect(sentence('ruling', { kind: 'clear' }, { bib: 4, kind: 'laps_down', laps_down: 1 }))
    .toBe('Bib 4: no ruling changed to 1 lap down');
  expect(sentence('ruling', { kind: 'clear' }, { bib: 4, kind: 'free_lap' }))
    .toBe('Bib 4: no ruling changed to free lap');
  expect(sentence('ruling', { kind: 'free_lap' }, { bib: 4, kind: 'free_lap' }))
    .toBe('Bib 4: free lap, saved again');
  expect(sentence('ruling', { kind: 'clear' }, { bib: 4, kind: 'dsq' }))
    .toBe('Bib 4: no ruling changed to dsq');
  expect(sentence('ruling', { kind: 'dq', source: 'photo' }, { bib: 4, kind: 'dq', source: 'judge' }))
    .toBe('Bib 4: DQ, source changed from photo to the judge');
  expect(sentence('crossing', { bib: 7, unresolved_sprint: false }, { bib: 7, unresolved_sprint: true }))
    .toBe('Crossing for bib 7: marked as an unresolved sprint');
  expect(sentence('crossing', { bib: 7, state: 'proposed' }, { bib: 7, state: 'accepted' }))
    .toBe('Crossing for bib 7: marked accepted');
  expect(sentence('entry', entry, { ...entry, category_id: 'd', rider_id: 's', team: null }))
    .toBe('Bib 7: moved to another category, given to another rider, team changed from Fixture to none');
  expect(sentence('entry', entry, { ...entry, bib: 8 })).toBe('Bib 7: bib changed to 8');
  expect(sentence('entry', entry, { ...entry })).toBe('Bib 7: start list entry updated');
  expect(sentence('rider', { name: 'A', hidden: true }, { bib: 9, name: 'A', hidden: false }))
    .toBe('Bib 9: shown in public results again');
  expect(sentence('rider', { name: 'A', hidden: false }, { bib: 9, name: 'A', hidden: false })).toBe('Bib 9: ');
  expect(sentence('note', null, null)).toBe('Results changed');
});
