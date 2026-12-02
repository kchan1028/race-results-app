import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/shared/engine/criterium-finishers.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { rankCriteriumFinishers } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

test('ranks laps first and finish order second, with independent category places', () => {
  const finishers = Object.freeze([
    { bib: 137, categoryId: 'A', finishOrder: 1, lapsDown: 1, elapsedMs: 240_000 },
    { bib: 101, categoryId: 'A', finishOrder: 2, lapsDown: 0, elapsedMs: 241_000 },
    { bib: 201, categoryId: 'B', finishOrder: 3, lapsDown: 0, elapsedMs: 241_400 },
    { bib: 102, categoryId: 'A', finishOrder: 4, lapsDown: 0, elapsedMs: null },
    { bib: 103, categoryId: 'A', finishOrder: 5, lapsDown: 0, elapsedMs: 241_800 },
  ]);

  const expected = [
    { ...finishers[1], place: 1 },
    { ...finishers[2], place: 1 },
    { ...finishers[3], place: 2 },
    { ...finishers[4], place: 3 },
    { ...finishers[0], place: 4 },
  ];
  assert.deepEqual(rankCriteriumFinishers(finishers), expected);
  assert.deepEqual(rankCriteriumFinishers(finishers.toReversed()), expected);
});

test('rejects ambiguous finish order and negative lap deficits', () => {
  const finisher = { bib: 101, categoryId: 'A', finishOrder: 1, lapsDown: 0, elapsedMs: 240_000 };
  assert.throws(() => rankCriteriumFinishers([finisher, { ...finisher, bib: 102 }]), RangeError);
  assert.throws(() => rankCriteriumFinishers([{ ...finisher, lapsDown: -1 }]), RangeError);
});
