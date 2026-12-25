// @covers src/shared/engine/series-standings.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/shared/engine/series-standings.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { computeSeriesStandings } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

const pointsByPlace = new Map([[1, 20], [2, 17], [3, 15], [4, 13]]);
const tieBreaks = ['most wins', 'best last result'];

// Riders listed in finish order for one category.
function event(eventId, finishers, { category = 'A', pointsMultiplier = 1 } = {}) {
  return { eventId, pointsMultiplier, results: finishers.map((riderId, index) => ({ riderId, category, place: index + 1 })) };
}

function table(events, options = {}) {
  return computeSeriesStandings({ pointsByPlace, tieBreaks, events, ...options })
    .map(({ category, standings }) => [category, standings.map(({ place, riderId, points }) => [place, riderId, points])]);
}

test('adds points across events and applies the multiplier', () => {
  const [{ standings }] = computeSeriesStandings({
    pointsByPlace, tieBreaks,
    events: [event('one', ['ana', 'bea', 'cy']), event('final', ['bea', 'cy', 'ana'], { pointsMultiplier: 2 })],
  });
  assert.deepEqual(standings, [
    { riderId: 'bea', place: 1, points: 57, wins: 1, events: [{ eventId: 'one', place: 2, points: 17 }, { eventId: 'final', place: 1, points: 40 }] },
    { riderId: 'ana', place: 2, points: 50, wins: 1, events: [{ eventId: 'one', place: 1, points: 20 }, { eventId: 'final', place: 3, points: 30 }] },
    { riderId: 'cy', place: 3, points: 49, wins: 0, events: [{ eventId: 'one', place: 3, points: 15 }, { eventId: 'final', place: 2, points: 34 }] },
  ]);
});

test('scores each category on its own and matches its name across events', () => {
  const upper = event('one', ['ana', 'bea'], { category: 'Women 3' });
  const other = event('one', ['cy'], { category: 'Men 3' });
  assert.deepEqual(table([
    { ...upper, results: [...upper.results, ...other.results] },
    event('two', ['bea'], { category: ' women 3 ' }),
  ]), [
    ['Men 3', [[1, 'cy', 20]]],
    ['women 3', [[1, 'bea', 37], [2, 'ana', 20]]],
  ]);
});

test('a rider who races two categories at one event scores in each', () => {
  const masters = event('one', ['ana', 'bea'], { category: 'Masters' });
  const open = event('one', ['cy', 'ana'], { category: 'Open' });
  assert.deepEqual(table([{ ...masters, results: [...masters.results, ...open.results] }]), [
    ['Masters', [[1, 'ana', 20], [2, 'bea', 17]]],
    ['Open', [[1, 'cy', 20], [2, 'ana', 17]]],
  ]);
});

test('breaks a tie by wins, then by the place at the last event', () => {
  const points = new Map([[1, 20], [2, 10], [3, 10], [4, 0]]);
  // ana wins once; bea and cy reach the same 20 points without a win.
  const events = [event('one', ['ana', 'bea', 'cy']), event('two', ['dot', 'cy', 'bea'])];
  assert.deepEqual(table(events, { pointsByPlace: points }), [
    ['A', [[1, 'dot', 20], [2, 'ana', 20], [3, 'cy', 20], [4, 'bea', 20]]],
  ]);
  // The rules apply in the series' own order.
  assert.deepEqual(table(events, { pointsByPlace: points, tieBreaks: ['best last result', 'most wins'] }), [
    ['A', [[1, 'dot', 20], [2, 'cy', 20], [3, 'bea', 20], [4, 'ana', 20]]],
  ]);
});

test('the last event is the last one that ran that category', () => {
  assert.deepEqual(table([
    event('one', ['ana', 'bea']), event('two', ['bea', 'ana']), event('three', ['cy'], { category: 'B' }),
  ]), [['A', [[1, 'bea', 37], [2, 'ana', 37]]], ['B', [[1, 'cy', 20]]]]);
});

test('a later event with no released results does not decide a tie', () => {
  const unreleased = { eventId: 'three', pointsMultiplier: 1, results: [] };
  assert.deepEqual(table([event('one', ['ana', 'bea']), event('two', ['bea', 'ana']), unreleased]),
    [['A', [[1, 'bea', 37], [2, 'ana', 37]]]]);
});

test('a last event that placed nobody does not fall back to an earlier one', () => {
  const unplaced = { eventId: 'three', pointsMultiplier: 1, results: ['ana', 'bea'].map((riderId) => ({ riderId, category: 'A', place: null })) };
  assert.deepEqual(table([event('one', ['ana', 'bea']), event('two', ['bea', 'ana']), unplaced]),
    [['A', [[1, 'ana', 37], [1, 'bea', 37]]]]);
  assert.deepEqual(table([unplaced]), []);
});

test('riders still tied share a place and the next place is skipped', () => {
  const events = [event('one', ['ana', 'bea', 'cy']), event('two', ['bea', 'ana', 'cy'])];
  assert.deepEqual(table(events, { tieBreaks: ['most wins'] }), [
    ['A', [[1, 'ana', 37], [1, 'bea', 37], [3, 'cy', 30]]],
  ]);
});

test('leaves out riders with no place or no points', () => {
  const results = [...event('one', ['ana', 'bea', 'cy', 'dot', 'eve']).results, { riderId: 'fay', category: 'A', place: null }];
  assert.deepEqual(table([{ eventId: 'one', pointsMultiplier: 1, results }])[0][1].map(([, riderId]) => riderId),
    ['ana', 'bea', 'cy', 'dot']);
  assert.deepEqual(table([]), []);
});

test('the order of rows within an event does not change the standings', () => {
  const first = event('one', ['ana', 'bea', 'cy']);
  const second = event('two', ['bea', 'ana', 'cy']);
  const reversed = [first, second].map((item) => ({ ...item, results: item.results.toReversed() }));
  assert.deepEqual(table(reversed, { tieBreaks: [] }), table([first, second], { tieBreaks: [] }));
});

test('one event spelling a category two ways gives the same name in any row order', () => {
  const results = [{ riderId: 'ana', category: 'women 3', place: 1 }, { riderId: 'bea', category: 'Women 3', place: 2 }];
  const named = (rows) => table([{ eventId: 'one', pointsMultiplier: 1, results: rows }])[0][0];
  assert.equal(named(results), 'Women 3');
  assert.equal(named(results.toReversed()), 'Women 3');
});

test('refuses a repeated event, a rider scored twice in one category at one event, a bad multiplier, and inexact totals', () => {
  const twice = event('one', ['ana', 'bea']);
  assert.throws(() => table([{ ...twice, results: [...twice.results, { riderId: 'ana', category: 'a ', place: 3 }] }]), RangeError);
  assert.throws(() => table([event('one', ['ana']), event('one', ['ana'])]), RangeError);
  assert.throws(() => table([event('one', ['ana'], { pointsMultiplier: 0 })]), RangeError);
  assert.throws(() => table([event('one', ['ana'], { pointsMultiplier: 100_000_000 })],
    { pointsByPlace: new Map([[1, 100_000_000]]) }), RangeError);
});
