// @covers src/shared/engine/crossing-order.ts
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import ts from 'typescript';

import { syntheticRaces } from '../fixtures/synthetic-races.mjs';

type Placeable = {
  crossing_id: string;
  crossed_at_ms: number | null;
  captured_at_ms: number;
  insert_before_crossing_id: string | null;
  bib?: number;
};

type OrderCrossings = <Row extends Placeable>(crossings: readonly Row[]) => Row[];

let orderCrossings: OrderCrossings;

test.beforeAll(async () => {
  const source = readFileSync('src/shared/engine/crossing-order.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  ({ orderCrossings } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`));
});

function row(
  crossing_id: string,
  crossed_at_ms: number | null,
  insert_before_crossing_id: string | null = null,
  captured_at_ms = 0,
): Placeable {
  return { crossing_id, crossed_at_ms, captured_at_ms, insert_before_crossing_id };
}

test('places the criterium video ruling before its measured anchor in any input order @smoke', () => {
  const race = syntheticRaces.find((candidate) => candidate.discipline === 'criterium');
  if (!race || !('rulings' in race) || !race.rulings[0]) {
    throw new Error('criterium fixture is missing its video ruling');
  }
  const ruling = race.rulings[0];
  const finalLap = race.crossings.filter(({ id }) => id.endsWith(`-${race.lapCount}`));
  const anchor = finalLap.find((crossing) => crossing.bib === ruling.beforeBib);
  if (!anchor || !('finishOrderPrefixAfterRuling' in race.expected)) {
    throw new Error('criterium fixture is missing the anchor crossing');
  }

  const rows = [
    ...finalLap.map(({ id, bib, timestampMs }) => ({ ...row(id, timestampMs), bib })),
    { ...row('video-102', null, anchor.id), bib: ruling.bib },
  ];

  for (const input of [rows, rows.toReversed()]) {
    const ordered = orderCrossings(Object.freeze(input));
    const videoAt = ordered.findIndex(({ crossing_id }) => crossing_id === 'video-102');

    expect(ordered.slice(0, 3).map(({ bib }) => bib)).toEqual(race.expected.finishOrderPrefixAfterRuling);
    expect(videoAt).toBeGreaterThanOrEqual(0);
    expect(ordered[videoAt + 1]?.crossing_id).toBe(anchor.id);
  }
});

test('breaks equal times by crossing id and keeps same-anchor placements in entry order', () => {
  const rows = [
    row('b', 1_000),
    row('a', 1_000),
    row('c', 2_000),
    row('later', null, 'c', 20),
    row('same-b', null, 'c', 30),
    row('same-a', null, 'c', 30),
    row('earlier', null, 'c', 10),
  ];

  for (const input of [rows, rows.toReversed()]) {
    expect(orderCrossings(Object.freeze(input)).map(({ crossing_id }) => crossing_id)).toEqual([
      'a',
      'b',
      'earlier',
      'later',
      'same-a',
      'same-b',
      'c',
    ]);
  }
});

test('rejects a placement with no anchor or an anchor outside the measured set @smoke', () => {
  expect(() => orderCrossings([row('x', null)])).toThrow(RangeError);
  expect(() => orderCrossings([row('a', 1_000), row('x', null, 'gone')])).toThrow(RangeError);
  expect(() => orderCrossings([
    row('y', null, 'x'),
    row('x', null, 'a'),
    row('a', 1),
  ])).toThrow(RangeError);
});
