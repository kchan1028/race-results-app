type CriteriumFinisher = {
  bib: number;
  categoryId: string;
  lapsDown: number;
  finishOrder: number;
  elapsedMs: number | null;
};

export function rankCriteriumFinishers<Row extends CriteriumFinisher>(
  finishers: readonly Row[],
): (Row & { place: number })[] {
  const seenOrder = new Set<number>();
  for (const { finishOrder, lapsDown } of finishers) {
    if (!Number.isSafeInteger(finishOrder) || finishOrder < 1 || seenOrder.has(finishOrder)) {
      throw new RangeError('Each wave finisher needs a unique positive finish order');
    }
    if (!Number.isSafeInteger(lapsDown) || lapsDown < 0) {
      throw new RangeError('Laps down must be a non-negative whole number');
    }
    seenOrder.add(finishOrder);
  }

  const ordered = [...finishers].sort(
    (left, right) => left.lapsDown - right.lapsDown || left.finishOrder - right.finishOrder,
  );
  const placesByCategory = new Map<string, number>();
  return ordered.map((row) => {
    const place = (placesByCategory.get(row.categoryId) ?? 0) + 1;
    placesByCategory.set(row.categoryId, place);
    return { ...row, place };
  });
}
