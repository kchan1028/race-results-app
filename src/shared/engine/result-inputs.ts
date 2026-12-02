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

export function selectActiveRulings<Row extends RulingVersion>(
  waveEntryIds: ReadonlySet<string>,
  versions: readonly Row[],
): Row[] {
  const waveVersions = versions.filter(({ entry_id }) => waveEntryIds.has(entry_id));
  return latestById(waveVersions, ({ entry_id }) => entry_id)
    .filter(({ kind }) => kind !== 'clear');
}
