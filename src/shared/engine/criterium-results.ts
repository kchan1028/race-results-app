import { orderCrossings } from './crossing-order';
import { rankCriteriumFinishers } from './criterium-finishers';
import { selectScoringCrossings } from './result-inputs';

type CrossingInput = Parameters<typeof selectScoringCrossings>[1][number] & {
  bib: number | null;
  captured_at_ms: number;
  crossed_at_ms: number | null;
  clock_offset_ms: number;
  device_id: string;
  insert_before_crossing_id: string | null;
  unresolved_sprint: boolean;
};

type DeviceWindow = {
  device_id: string;
  active_from_ms: number;
  active_to_ms: number | null;
};

type ScoringEntry = { entry_id: string; bib: number; category_id: string };
type RulingType = 'clear' | 'laps_down' | 'free_lap' | 'pulled' | 'dns' | 'dnf' | 'dq' | 'otl';
type Ruling = {
  entry_id: string;
  kind: RulingType;
  laps_down: number | null;
  pull_lap: number | null;
  pull_order: number | null;
};

const nonFinisherOrder = { pulled: 0, otl: 1, dnf: 2, dns: 3, dq: 4 } as const;
type NonFinisherKind = keyof typeof nonFinisherOrder;

function isNonFinisher(kind: RulingType): kind is NonFinisherKind {
  return Object.hasOwn(nonFinisherOrder, kind);
}

export function scoringCrossingsInDeviceWindows(
  raceId: string,
  versions: readonly CrossingInput[],
  devices: readonly DeviceWindow[],
) {
  const windows = new Map(devices.map((device) => [device.device_id, device]));
  const accepted = selectScoringCrossings(raceId, versions);
  const crossings = accepted.flatMap((row) => {
    if (row.crossed_at_ms === null) return [row];
    const time = row.crossed_at_ms - row.clock_offset_ms;
    const window = windows.get(row.device_id);
    if (!window || time < window.active_from_ms || (window.active_to_ms !== null && time >= window.active_to_ms)) {
      return [];
    }
    return [{ ...row, crossed_at_ms: time }];
  });

  // Placements before a crossing from a replaced or unregistered device do not count.
  // Leave a missing or deleted anchor visible so orderCrossings can reject the stale ruling.
  const skipped = new Set(accepted.map((row) => row.crossing_id));
  for (const crossing of crossings) skipped.delete(crossing.crossing_id);
  return crossings.filter((row) =>
    row.insert_before_crossing_id === null || !skipped.has(row.insert_before_crossing_id));
}

export function computeCriteriumResults({
  roster, crossings, rulings, lapCount, gunTimeMs,
}: {
  roster: readonly ScoringEntry[];
  crossings: readonly CrossingInput[];
  rulings: readonly Ruling[];
  lapCount: number;
  gunTimeMs: number;
}) {
  if (!Number.isSafeInteger(lapCount) || lapCount < 1 || !Number.isSafeInteger(gunTimeMs) || gunTimeMs < 0) {
    throw new RangeError('A criterium needs a lap count and gun time');
  }

  const finishByBib = new Map<number, { order: number; time: number | null }>();
  orderCrossings(crossings).forEach((crossing, index) => {
    if (crossing.bib !== null) finishByBib.set(crossing.bib, { order: index + 1, time: crossing.crossed_at_ms });
  });
  const rulingByEntry = new Map(rulings.map((ruling) => [ruling.entry_id, ruling]));
  const finishers = [];
  const nonFinishers = [];

  for (const entry of roster) {
    const ruling = rulingByEntry.get(entry.entry_id);
    const kind = ruling?.kind ?? 'clear';
    if (isNonFinisher(kind)) {
      const pullLap = ruling?.pull_lap ?? null;
      const pullOrder = ruling?.pull_order ?? null;
      if (kind === 'pulled' && (pullLap === null || pullLap > lapCount || pullOrder === null)) {
        throw new RangeError('A pulled rider needs a valid lap and pull order');
      }
      nonFinishers.push({ bib: entry.bib, categoryId: entry.category_id, kind, pullLap, pullOrder });
      continue;
    }

    const finish = finishByBib.get(entry.bib);
    if (!finish) continue;
    const lapsDown = kind === 'laps_down' ? (ruling?.laps_down ?? 0) : 0;
    const elapsedMs = finish.time === null ? null : finish.time - gunTimeMs;
    if (lapsDown >= lapCount || (elapsedMs !== null && elapsedMs < 0)) {
      throw new RangeError('A finisher cannot exceed the wave lap count or finish before the gun');
    }
    finishers.push({
      bib: entry.bib, categoryId: entry.category_id, lapsDown,
      finishOrder: finish.order, elapsedMs, status: 'OK' as const,
    });
  }

  const ranked = rankCriteriumFinishers(finishers);
  const places = new Map<string, number>();
  for (const row of ranked) places.set(row.categoryId, row.place);
  nonFinishers.sort((left, right) =>
    nonFinisherOrder[left.kind] - nonFinisherOrder[right.kind]
    || (right.pullLap ?? 0) - (left.pullLap ?? 0)
    || (left.pullOrder ?? 0) - (right.pullOrder ?? 0)
    || left.bib - right.bib);
  return [
    ...ranked,
    ...nonFinishers.map(({ bib, categoryId, kind, pullLap }) => {
      const place = kind === 'pulled' ? (places.get(categoryId) ?? 0) + 1 : null;
      if (place !== null) places.set(categoryId, place);
      return {
        bib, categoryId, place, status: kind.toUpperCase(),
        lapsDown: pullLap === null ? null : lapCount - pullLap,
        finishOrder: null, elapsedMs: null,
      };
    }),
  ];
}
