type Version = { version: number };

type CrossingVersion = Version & {
  race_id: string;
  crossing_id: string;
  state: string;
  deleted: boolean;
};

type RulingVersion = Version & {
  entry_id: string;
  kind: string;
};

function latestById<Row extends Version>(
  rows: readonly Row[],
  idOf: (row: Row) => string,
): Row[] {
  const latest = new Map<string, Row>();
  for (const row of rows) {
    const id = idOf(row);
    const previous = latest.get(id);
    if (!previous || previous.version < row.version) latest.set(id, row);
  }

  return Array.from(latest.entries())
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, row]) => row);
}

export function selectScoringCrossings<Row extends CrossingVersion>(
  raceId: string,
  versions: readonly Row[],
): Row[] {
  const waveVersions = versions.filter(({ race_id }) => race_id === raceId);
  return latestById(waveVersions, ({ crossing_id }) => crossing_id)
    .filter(({ state, deleted }) => state === 'accepted' && !deleted);
}

type ReviewableCrossingVersion = CrossingVersion & {
  bib: number | null;
  crossed_at_ms: number | null;
  unresolved_sprint?: boolean;
};

export function selectCrossingsToFix<Row extends ReviewableCrossingVersion>(
  raceId: string,
  waveBibs: ReadonlySet<number>,
  versions: readonly Row[],
): Row[] {
  const crossings = selectScoringCrossings(raceId, versions);
  const flagged = new Set<string>();
  const measured: { id: string; bib: number; timeMs: number }[] = [];

  for (const { crossing_id, bib, crossed_at_ms, unresolved_sprint } of crossings) {
    if (bib === null) {
      if (!unresolved_sprint) flagged.add(crossing_id);
    } else if (!waveBibs.has(bib)) {
      flagged.add(crossing_id);
    } else if (crossed_at_ms !== null) {
      measured.push({ id: crossing_id, bib, timeMs: crossed_at_ms });
    }
  }

  measured.sort((left, right) => left.timeMs - right.timeMs);
  const previousByBib = new Map<number, (typeof measured)[number]>();
  for (const crossing of measured) {
    const previous = previousByBib.get(crossing.bib);
    if (previous && crossing.timeMs - previous.timeMs <= 2_000) {
      flagged.add(previous.id);
      flagged.add(crossing.id);
    }
    previousByBib.set(crossing.bib, crossing);
  }

  return crossings.filter(({ crossing_id }) => flagged.has(crossing_id));
}

export function selectActiveRulings<Row extends RulingVersion>(
  waveEntryIds: ReadonlySet<string>,
  versions: readonly Row[],
): Row[] {
  const waveVersions = versions.filter(({ entry_id }) => waveEntryIds.has(entry_id));
  return latestById(waveVersions, ({ entry_id }) => entry_id)
    .filter(({ kind }) => kind !== 'clear');
}
