import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syntheticRaces } from './synthetic-races.mjs';

const [road, crit] = syntheticRaces;

test('each race day has an independent roster and valid crossing references', () => {
  assert.notEqual(road.eventId, crit.eventId);
  assert.equal(road.entries[0].bib, crit.entries[0].bib);
  assert.notEqual(road.entries[0].riderId, crit.entries[0].riderId);

  const crossings = syntheticRaces.flatMap((race) => race.crossings);
  assert.equal(new Set(crossings.map(({ id }) => id)).size, crossings.length);

  for (const race of syntheticRaces) {
    const entries = new Map(race.entries.map((entry) => [entry.bib, entry]));
    assert.equal(entries.size, race.entries.length);
    for (const crossing of race.crossings) {
      assert.ok(entries.has(crossing.bib));
      assert.notEqual(entries.get(crossing.bib).status, 'DNS');
      assert.ok(Number.isSafeInteger(crossing.timestampMs));
      assert.ok(crossing.timestampMs > race.gunTimeMs);
      assert.equal(crossing.state, 'accepted');
    }
  }
});

test('road fixture has a same-category bunch finish and a partial race', () => {
  const [firstBib, secondBib] = road.expected.sameGroupBibs;
  const entry = (bib) => road.entries.find((rider) => rider.bib === bib);
  const recorded = (bib) => road.crossings.filter((crossing) => crossing.bib === bib);
  assert.equal(entry(firstBib).category, entry(secondBib).category);
  assert.equal(recorded(secondBib).at(-1).timestampMs - recorded(firstBib).at(-1).timestampMs, 400);
  assert.equal(recorded(road.expected.dnfBib).length, 1);
  assert.equal(entry(road.expected.dnfBib).status, 'DNF');
});

test('criterium fixture distinguishes a lapped rider from a missed wheel', () => {
  const [ruling] = crit.rulings;
  const recorded = (bib) => crit.crossings.filter((crossing) => crossing.bib === bib);
  assert.equal(recorded(ruling.bib).length, crit.lapCount - 1);
  assert.equal(recorded(137).length, crit.lapCount - 1);
  assert.deepEqual(ruling, { bib: 102, afterBib: 101, beforeBib: 103, source: 'video', measured: false });
  assert.ok(recorded(ruling.afterBib).at(-1).timestampMs < recorded(ruling.beforeBib).at(-1).timestampMs);
  for (const [index, bib] of crit.expected.pulledOrder.entries()) {
    const entry = crit.entries.find((rider) => rider.bib === bib);
    assert.equal(entry.status, 'PULLED');
    assert.equal(entry.pullOrder, index + 1);
    assert.equal(entry.lapCredit, 20);
    assert.equal(recorded(bib).length, entry.lapCredit);
  }
});
