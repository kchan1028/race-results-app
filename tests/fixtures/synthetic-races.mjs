// All riders, teams, race inputs, and results are fictional.
const firstBib = 101;

function makeEntries(eventId, count) {
  return Array.from({ length: count }, (_, index) => ({
    bib: firstBib + index,
    riderId: `${eventId}-rider-${index + 1}`,
    name: `Fixture Rider ${index + 1}`,
    team: `Fixture Team ${index % 3 + 1}`,
    category: index % 2 === 0 ? 'A' : 'B',
    status: 'OK',
  }));
}

function crossing(eventId, gunTimeMs, bib, lap, elapsedMs) {
  return {
    id: `${eventId}-${bib}-${lap}`,
    bib,
    timestampMs: gunTimeMs + elapsedMs,
    source: 'manual',
    state: 'accepted',
  };
}

function roadRace() {
  const eventId = 'fixture-hills';
  const gunTimeMs = Date.UTC(2030, 3, 6, 16);
  const lapCount = 3;
  const entries = makeEntries(eventId, 36);
  entries[34].status = 'DNF';
  entries[35].status = 'DNS';

  const crossings = entries.flatMap(({ bib, status }, index) => {
    const laps = status === 'DNS' ? 0 : status === 'DNF' ? 1 : lapCount;
    // Riders 101 and 103 share category A and finish 400 ms apart.
    const groupOffsetMs = Math.floor(index / 4) * 12_000 + index % 4 * 200;
    return Array.from({ length: laps }, (_, lap) =>
      crossing(eventId, gunTimeMs, bib, lap + 1, (lap + 1) * 1_680_000 + groupOffsetMs));
  });

  return {
    eventId, discipline: 'road', timezone: 'America/Los_Angeles',
    gunTimeMs, lapCount, entries, crossings,
    expected: {
      categoryLeaders: { A: 101, B: 102 },
      finishCrossingOrderPrefix: [101, 102, 103, 104, 105],
      sameGroupBibs: [101, 103],
      dnfBib: 135,
      dnsBib: 136,
    },
  };
}

function criterium() {
  const eventId = 'fixture-streets';
  const gunTimeMs = Date.UTC(2030, 3, 7, 16);
  const lapCount = 24;
  const entries = makeEntries(eventId, 40);
  for (const entry of entries) entry.category = 'A';
  Object.assign(entries[37], { status: 'PULLED', lapCredit: 20, pullOrder: 2 });
  Object.assign(entries[38], { status: 'PULLED', lapCredit: 20, pullOrder: 1 });
  entries[39].status = 'DNS';

  const crossings = entries.flatMap(({ bib, status, lapCredit }, index) => {
    const laps = status === 'DNS' ? 0 : lapCredit ?? (bib === 137 ? 23 : lapCount);
    return Array.from({ length: laps }, (_, lap) => {
      const offsetMs = bib === 137 ? 60_000 : index * 240;
      return crossing(eventId, gunTimeMs, bib, lap + 1, (lap + 1) * 75_000 + offsetMs);
    });
  });

  // The timer missed bib 102's final crossing. Video confirms wheel order only.
  return {
    eventId, discipline: 'criterium', timezone: 'America/Los_Angeles',
    gunTimeMs, lapCount, entries,
    crossings: crossings.filter(({ id }) => id !== `${eventId}-102-${lapCount}`),
    rulings: [{ bib: 102, afterBib: 101, beforeBib: 103, source: 'video', measured: false }],
    expected: {
      finishOrderPrefixAfterRuling: [101, 102, 103],
      lapsDown: { 137: 1 },
      pulledOrder: [139, 138],
      dnsBib: 140,
      excludedFromTimeComparison: [102],
    },
  };
}

export const syntheticRaces = [roadRace(), criterium()];
