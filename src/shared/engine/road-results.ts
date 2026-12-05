import { orderCrossings } from './crossing-order';

export const roadGroupGapMs = 1_000;
const groupBoundaryToleranceMs = 300;
const nonFinisherOrder = ['pulled', 'otl', 'dnf', 'dns', 'dq'] as const;

type NonFinisher = typeof nonFinisherOrder[number];
type RoadCrossing = Parameters<typeof orderCrossings>[0][number] & { bib: number | null };
type RoadEntry = { entry_id: string; bib: number; category_id: string };
type RoadRuling = {
  entry_id: string;
  kind: NonFinisher | 'clear' | 'laps_down' | 'free_lap';
  pull_lap: number | null;
  pull_order: number | null;
};

export type RoadResult = {
  bib: number;
  categoryId: string;
  status: 'OK' | Uppercase<NonFinisher>;
  place: number | null;
  finishOrder: number | null;
  elapsedMs: number | null;
  groupElapsedMs: number | null;
  gapMs: number | null;
  nearGroupBoundary: boolean;
  uncertainGroupTime: boolean;
  timeLimitPending: boolean;
};

function isNonFinisher(kind: RoadRuling['kind']): kind is NonFinisher {
  return nonFinisherOrder.some((status) => status === kind);
}

export function computeRoadResults({ roster, crossings, rulings, gunTimeMs, timeLimitPercent }: {
  roster: readonly RoadEntry[];
  crossings: readonly RoadCrossing[];
  rulings: readonly RoadRuling[];
  gunTimeMs: number;
  timeLimitPercent?: number;
}): RoadResult[] {
  if (!Number.isSafeInteger(gunTimeMs) || gunTimeMs < 0) throw new RangeError('A road result needs a gun time');
  if (timeLimitPercent !== undefined && (!Number.isFinite(timeLimitPercent) || timeLimitPercent <= 0)) {
    throw new RangeError('A road time limit needs a positive percentage');
  }

  const entries = new Map(roster.map((entry) => [entry.bib, entry]));
  const rulingByEntry = new Map(rulings.map((ruling) => [ruling.entry_id, ruling]));
  const scoredCrossings = orderCrossings(crossings);
  const lastByBib = new Map(scoredCrossings.map((crossing) => [crossing.bib, crossing]));
  const finishers: RoadResult[] = [];
  const nonFinishers: { result: RoadResult; status: NonFinisher; lap: number; order: number }[] = [];
  const categoryLeader = new Map<string, number | null>();
  const categoryPlaces = new Map<string, number>();
  let winnerTime: number | null = null;
  let previousMeasured: number | null = null;
  let groupTime: number | null = null;
  let finishOrder = 0;
  let uncertainGroupTime = false;
  let unmeasuredSinceLast = false;

  for (const entry of roster) {
    const ruling = rulingByEntry.get(entry.entry_id);
    if (!ruling || !isNonFinisher(ruling.kind)) continue;
    const { kind } = ruling;
    nonFinishers.push({
      status: kind, lap: ruling.pull_lap ?? 0, order: ruling.pull_order ?? 0,
      result: {
        bib: entry.bib, categoryId: entry.category_id, status: kind.toUpperCase() as Uppercase<NonFinisher>,
        place: null, finishOrder: null, elapsedMs: null, groupElapsedMs: null, gapMs: null,
        nearGroupBoundary: false, uncertainGroupTime: false, timeLimitPending: false,
      },
    });
  }

  for (const crossing of scoredCrossings) {
    const { bib, crossed_at_ms } = crossing;
    if (bib === null || lastByBib.get(bib) !== crossing) continue;
    const entry = entries.get(bib);
    if (!entry || isNonFinisher(rulingByEntry.get(entry.entry_id)?.kind ?? 'clear')) continue;
    const { category_id: categoryId } = entry;
    const elapsedMs = crossed_at_ms === null ? null : crossed_at_ms - gunTimeMs;
    let nearGroupBoundary = false;
    if (elapsedMs === null) {
      unmeasuredSinceLast = true;
    } else {
      if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0) throw new RangeError('A road finisher cannot finish before the gun');
      if (finishers.length === 0) winnerTime = elapsedMs;
      const separation = previousMeasured === null ? null : elapsedMs - previousMeasured;
      nearGroupBoundary = separation !== null && Math.abs(separation - roadGroupGapMs) <= groupBoundaryToleranceMs;
      if (separation === null || separation >= roadGroupGapMs) {
        groupTime = elapsedMs;
        uncertainGroupTime = unmeasuredSinceLast;
      }
      previousMeasured = elapsedMs;
      unmeasuredSinceLast = false;
    }

    const groupElapsedMs = elapsedMs === null ? null : groupTime;
    if (!categoryLeader.has(categoryId)) categoryLeader.set(categoryId, groupElapsedMs);
    const leader = categoryLeader.get(categoryId);
    const timeLimitPending = timeLimitPercent !== undefined
      && (winnerTime === null || groupElapsedMs === null || uncertainGroupTime);
    const overLimit = timeLimitPercent !== undefined && winnerTime !== null
      && groupElapsedMs !== null && !uncertainGroupTime
      && groupElapsedMs > winnerTime * (1 + timeLimitPercent / 100);
    const categoryPlace = (categoryPlaces.get(categoryId) ?? 0) + 1;
    finishOrder += 1;
    const result: RoadResult = {
      bib, categoryId, status: overLimit ? 'OTL' : 'OK',
      place: overLimit ? null : categoryPlace, finishOrder, elapsedMs, groupElapsedMs,
      gapMs: leader == null || groupElapsedMs === null ? null : groupElapsedMs - leader,
      nearGroupBoundary, uncertainGroupTime: elapsedMs === null || uncertainGroupTime, timeLimitPending,
    };
    if (overLimit) {
      nonFinishers.push({ result, status: 'otl', lap: 0, order: finishOrder });
    } else {
      categoryPlaces.set(categoryId, categoryPlace);
      finishers.push(result);
    }
  }

  nonFinishers.sort((a, b) =>
    nonFinisherOrder.indexOf(a.status) - nonFinisherOrder.indexOf(b.status)
    || b.lap - a.lap || a.order - b.order || a.result.bib - b.result.bib,
  );
  return [...finishers, ...nonFinishers.map(({ result, status }) => {
    if (status !== 'pulled') return result;
    const place = (categoryPlaces.get(result.categoryId) ?? 0) + 1;
    categoryPlaces.set(result.categoryId, place);
    return { ...result, place };
  })];
}
