type PlaceableCrossing = {
  crossing_id: string;
  crossed_at_ms: number | null;
  captured_at_ms: number;
  insert_before_crossing_id: string | null;
};

function compareIds(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// Orders a wave's scoring crossings as they passed the line. Measured crossings sort by time.
// An unmeasured crossing (a video placement) sits just before its measured anchor; several
// placed before one anchor keep the order they were entered in.
export function orderCrossings<Row extends PlaceableCrossing>(crossings: readonly Row[]): Row[] {
  const measured: Row[] = [];
  const placedBefore = new Map<string, Row[]>();
  for (const row of crossings) {
    if (row.crossed_at_ms !== null) {
      measured.push(row);
      continue;
    }
    if (row.insert_before_crossing_id === null) {
      throw new RangeError('An unmeasured crossing needs a measured crossing to place it before');
    }
    const placed = placedBefore.get(row.insert_before_crossing_id) ?? [];
    placed.push(row);
    placedBefore.set(row.insert_before_crossing_id, placed);
  }

  measured.sort((left, right) =>
    left.crossed_at_ms! - right.crossed_at_ms! || compareIds(left.crossing_id, right.crossing_id));
  const measuredIds = new Set(measured.map(({ crossing_id }) => crossing_id));
  for (const anchorId of placedBefore.keys()) {
    if (!measuredIds.has(anchorId)) {
      throw new RangeError('A placement anchor must be a measured scoring crossing in the same set');
    }
  }

  return measured.flatMap((row) => [
    ...(placedBefore.get(row.crossing_id) ?? []).sort((left, right) =>
      left.captured_at_ms - right.captured_at_ms || compareIds(left.crossing_id, right.crossing_id)),
    row,
  ]);
}
