export const seriesTieBreaks = ['most wins', 'best last result'] as const;
export type SeriesTieBreak = typeof seriesTieBreaks[number];

export type SeriesEvent = {
  eventId: string;
  pointsMultiplier: number;
  /**
   * One row per rider in each category; a rider may race two categories at one event and scores in both.
   * `place` is the place within the category, or null for a rider who was not placed.
   */
  results: readonly { riderId: string; category: string; place: number | null }[];
};

export type SeriesStanding = {
  riderId: string;
  /** Riders still tied after every tie-break share a place. */
  place: number;
  points: number;
  wins: number;
  events: { eventId: string; place: number; points: number }[];
};

export type SeriesCategory = { category: string; standings: SeriesStanding[] };

function categoryKey(name: string) {
  return name.trim().toLowerCase();
}

/**
 * Adds up each rider's points per category. `events` holds the events that count, oldest first.
 * Categories match across events by name, ignoring case and outer spaces, as rider import does.
 */
export function computeSeriesStandings({ pointsByPlace, tieBreaks, events }: {
  pointsByPlace: ReadonlyMap<number, number>;
  tieBreaks: readonly SeriesTieBreak[];
  events: readonly SeriesEvent[];
}): SeriesCategory[] {
  const categories = new Map<string, { name: string; lastEventId: string; riders: Map<string, SeriesStanding> }>();

  if (new Set(events.map(({ eventId }) => eventId)).size !== events.length) {
    throw new RangeError('An event counts once in a series');
  }
  for (const { eventId, pointsMultiplier, results } of events) {
    if (!Number.isSafeInteger(pointsMultiplier) || pointsMultiplier < 1) {
      throw new RangeError('A series event needs a positive whole multiplier');
    }
    const scored = new Set<string>();
    for (const { riderId, category, place } of results) {
      const key = categoryKey(category);
      const scoredKey = JSON.stringify([key, riderId]);
      if (scored.has(scoredKey)) throw new RangeError('A rider has two results in one category at one event');
      scored.add(scoredKey);

      const group = categories.get(key) ?? { name: '', lastEventId: '', riders: new Map<string, SeriesStanding>() };
      categories.set(key, group);
      // Show the latest event's spelling. If one event spells it two ways, the choice can't depend on row order.
      const name = category.trim();
      if (group.lastEventId !== eventId || name < group.name) group.name = name;
      group.lastEventId = eventId;
      if (place === null) continue;
      const rider = group.riders.get(riderId) ?? { riderId, place: 0, points: 0, wins: 0, events: [] };
      group.riders.set(riderId, rider);
      const points = (pointsByPlace.get(place) ?? 0) * pointsMultiplier;
      rider.points += points;
      // Larger totals lose exact arithmetic, which could award a false tie.
      if (!Number.isSafeInteger(rider.points)) throw new RangeError('Series points are too large to add up exactly');
      if (place === 1) rider.wins += 1;
      rider.events.push({ eventId, place, points });
    }
  }

  return [...categories]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, { name, lastEventId, riders }]) => {
      // The rider's place at the category's latest event. A rider not placed there sorts last.
      const lastPlace = (rider: SeriesStanding) =>
        rider.events.find(({ eventId }) => eventId === lastEventId)?.place ?? Number.MAX_SAFE_INTEGER;
      const compare = (a: SeriesStanding, b: SeriesStanding) => {
        let order = b.points - a.points;
        for (const rule of tieBreaks) {
          if (order !== 0) break;
          order = rule === 'most wins' ? b.wins - a.wins : lastPlace(a) - lastPlace(b);
        }
        return order;
      };
      const standings = [...riders.values()]
        .filter(({ points }) => points > 0)
        .sort((a, b) => compare(a, b) || (a.riderId < b.riderId ? -1 : 1));
      standings.forEach((rider, index) => {
        const previous = standings[index - 1];
        rider.place = previous && compare(previous, rider) === 0 ? previous.place : index + 1;
      });
      return { category: name, standings };
    })
    .filter(({ standings }) => standings.length > 0);
}
