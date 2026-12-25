// @covers src/shared/engine/series-standings.ts
// @covers supabase/migrations/20261225100000_series_tie_break_rules.sql
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { computeSeriesStandings, seriesTieBreaks, type SeriesEvent } from '../../src/shared/engine/series-standings';

const pointsByPlace = new Map([[1, 20], [2, 17], [3, 15], [4, 13]]);
const tieBreaks = [...seriesTieBreaks];

function event(
  eventId: string,
  finishers: string[],
  { category = 'A', pointsMultiplier = 1 }: { category?: string; pointsMultiplier?: number } = {},
): SeriesEvent {
  return {
    eventId,
    pointsMultiplier,
    results: finishers.map((riderId, index) => ({ riderId, category, place: index + 1 })),
  };
}

function table(events: SeriesEvent[], options: { pointsByPlace?: Map<number, number>; tieBreaks?: readonly typeof seriesTieBreaks[number][] } = {}) {
  return computeSeriesStandings({ pointsByPlace, tieBreaks, events, ...options })
    .map(({ category, standings }) => [category, standings.map(({ place, riderId, points }) => [place, riderId, points])]);
}

test('series points add across events, apply the multiplier, and rank the category @smoke', () => {
  const [{ category, standings }] = computeSeriesStandings({
    pointsByPlace,
    tieBreaks,
    events: [event('one', ['ana', 'bea', 'cy']), event('final', ['bea', 'cy', 'ana'], { pointsMultiplier: 2 })],
  });

  expect(category).toBe('A');
  expect(standings).toEqual([
    { riderId: 'bea', place: 1, points: 57, wins: 1, events: [{ eventId: 'one', place: 2, points: 17 }, { eventId: 'final', place: 1, points: 40 }] },
    { riderId: 'ana', place: 2, points: 50, wins: 1, events: [{ eventId: 'one', place: 1, points: 20 }, { eventId: 'final', place: 3, points: 30 }] },
    { riderId: 'cy', place: 3, points: 49, wins: 0, events: [{ eventId: 'one', place: 3, points: 15 }, { eventId: 'final', place: 2, points: 34 }] },
  ]);
});

test('categories stay separate, match by name, and a rider scores in each category raced @smoke', () => {
  const women = event('one', ['ana', 'bea'], { category: 'Women 3' });
  const men = event('one', ['cy'], { category: 'Men 3' });
  const masters = event('cup', ['ana', 'bea'], { category: 'Masters' });
  const open = event('cup', ['cy', 'ana'], { category: 'Open' });

  expect(table([
    { ...women, results: [...women.results, ...men.results] },
    event('two', ['bea'], { category: ' women 3 ' }),
  ])).toEqual([
    ['Men 3', [[1, 'cy', 20]]],
    ['women 3', [[1, 'bea', 37], [2, 'ana', 20]]],
  ]);
  expect(table([{ ...masters, results: [...masters.results, ...open.results] }])).toEqual([
    ['Masters', [[1, 'ana', 20], [2, 'bea', 17]]],
    ['Open', [[1, 'cy', 20], [2, 'ana', 17]]],
  ]);
});

test('a tie breaks by the series rule order, using the category latest event @smoke', () => {
  const points = new Map([[1, 20], [2, 10], [3, 10], [4, 0]]);
  const events = [event('one', ['ana', 'bea', 'cy']), event('two', ['dot', 'cy', 'bea'])];

  expect(table(events, { pointsByPlace: points })).toEqual([
    ['A', [[1, 'dot', 20], [2, 'ana', 20], [3, 'cy', 20], [4, 'bea', 20]]],
  ]);
  expect(table(events, { pointsByPlace: points, tieBreaks: ['best last result', 'most wins'] })).toEqual([
    ['A', [[1, 'dot', 20], [2, 'cy', 20], [3, 'bea', 20], [4, 'ana', 20]]],
  ]);
  expect(table([
    event('one', ['ana', 'bea']),
    event('two', ['bea', 'ana']),
    event('three', ['cy'], { category: 'B' }),
  ])).toEqual([
    ['A', [[1, 'bea', 37], [2, 'ana', 37]]],
    ['B', [[1, 'cy', 20]]],
  ]);
});

test('a later event with no released results does not decide a tie @smoke', () => {
  const unreleased: SeriesEvent = { eventId: 'three', pointsMultiplier: 1, results: [] };

  expect(table([event('one', ['ana', 'bea']), event('two', ['bea', 'ana']), unreleased])).toEqual([
    ['A', [[1, 'bea', 37], [2, 'ana', 37]]],
  ]);
});

test('a last event that placed nobody does not fall back to an earlier place', () => {
  const unplaced: SeriesEvent = {
    eventId: 'three',
    pointsMultiplier: 1,
    results: ['ana', 'bea'].map((riderId) => ({ riderId, category: 'A', place: null })),
  };

  expect(table([event('one', ['ana', 'bea']), event('two', ['bea', 'ana']), unplaced])).toEqual([
    ['A', [[1, 'ana', 37], [1, 'bea', 37]]],
  ]);
  expect(table([unplaced])).toEqual([]);
});

test('riders still tied share a place and the next place is skipped', () => {
  expect(table(
    [event('one', ['ana', 'bea', 'cy']), event('two', ['bea', 'ana', 'cy'])],
    { tieBreaks: ['most wins'] },
  )).toEqual([
    ['A', [[1, 'ana', 37], [1, 'bea', 37], [3, 'cy', 30]]],
  ]);
});

test('a place outside the points table and a rider with no place earn nothing', () => {
  const results = [
    ...event('one', ['ana', 'bea', 'cy', 'dot']).results,
    { riderId: 'eve', category: 'A', place: 5 },
    { riderId: 'fay', category: 'A', place: null },
  ];

  expect(table([{ eventId: 'one', pointsMultiplier: 1, results }])).toEqual([
    ['A', [[1, 'ana', 20], [2, 'bea', 17], [3, 'cy', 15], [4, 'dot', 13]]],
  ]);
  expect(table([])).toEqual([]);
});

test('row order does not change standings or which spelling of a category is shown', () => {
  const first = event('one', ['ana', 'bea', 'cy']);
  const second = event('two', ['bea', 'ana', 'cy']);
  const reversed = [first, second].map((item) => ({ ...item, results: item.results.toReversed() }));
  expect(table(reversed, { tieBreaks: [] })).toEqual(table([first, second], { tieBreaks: [] }));

  const spellings = [
    { riderId: 'ana', category: 'women 3', place: 1 },
    { riderId: 'bea', category: 'Women 3', place: 2 },
  ];
  const named = (rows: typeof spellings) => table([{ eventId: 'one', pointsMultiplier: 1, results: rows }])[0][0];
  expect(named(spellings)).toBe('Women 3');
  expect(named(spellings.toReversed())).toBe('Women 3');
});

test('refuses a repeated event, a rider scored twice in one category, a bad multiplier, and inexact totals', () => {
  const twice = event('one', ['ana', 'bea']);

  expect(() => table([{ ...twice, results: [...twice.results, { riderId: 'ana', category: 'a ', place: 3 }] }]))
    .toThrow('A rider has two results in one category at one event');
  expect(() => table([event('one', ['ana']), event('one', ['bea'])]))
    .toThrow('An event counts once in a series');
  expect(() => table([event('one', ['ana'], { pointsMultiplier: 0 })]))
    .toThrow('A series event needs a positive whole multiplier');
  expect(() => table([event('one', ['ana'], { pointsMultiplier: 1.5 })]))
    .toThrow('A series event needs a positive whole multiplier');
  expect(() => table(
    [event('one', ['ana'], { pointsMultiplier: 100_000_000 })],
    { pointsByPlace: new Map([[1, 100_000_000]]) },
  )).toThrow('Series points are too large to add up exactly');
});

test('the stored tie-break check allows exactly the rules the standings apply', () => {
  const migration = readFileSync('supabase/migrations/20261225100000_series_tie_break_rules.sql', 'utf8');
  const check = migration.match(/check \(rule in \(([^)]+)\)\)/);

  expect(seriesTieBreaks).toEqual(['most wins', 'best last result']);
  expect(check).not.toBeNull();
  expect(check?.[1].split(',').map((part) => part.trim().replaceAll("'", ''))).toEqual([...seriesTieBreaks]);
});
