export type ResultChange = {
  id: number;
  atMs: number;
  action: string;
  reason: string | null;
  /** True when the reader's own account made the change. */
  mine: boolean;
  /** False when a database script made the change. */
  byAccount: boolean;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

const rulingNames: Record<string, string> = {
  clear: 'no ruling', dnf: 'DNF', dns: 'DNS', dq: 'DQ', otl: 'OTL',
  laps_down: 'laps down', pulled: 'pulled', free_lap: 'free lap',
};

function ruling(value: ResultChange['before']) {
  const kind = String(value?.kind ?? 'clear');
  const name = rulingNames[kind] ?? kind;
  if (kind === 'laps_down') return `${value?.laps_down} ${value?.laps_down === 1 ? 'lap' : 'laps'} down`;
  if (kind === 'pulled') return `pulled on lap ${value?.pull_lap}, order ${value?.pull_order}`;
  return name;
}

const rider = (bib: unknown) => bib == null ? 'an unknown rider' : `bib ${bib}`;

/** One logged change as a plain sentence. `clock` prints a time in the event's timezone. */
export function describeChange({ action, before, after }: ResultChange, clock: (ms: number) => string) {
  const snapshot = (after ?? before)?.snapshot;
  switch (action) {
    case 'released': return `Snapshot ${snapshot} released`;
    case 'withdrawn': return `Snapshot ${snapshot} withdrawn`;
    case 'approved': return `Snapshot ${snapshot} approved${after?.approval === 'automatic' ? ' automatically' : ''}`;
    case 'signed_off': return `Snapshot ${snapshot} signed off`;
    case 'reopened': return `Snapshot ${snapshot} reopened`;
    case 'crossing':
      if (!before) return `Crossing added for ${rider(after?.bib)}`;
      if (after?.deleted && !before.deleted) return `Crossing removed for ${rider(before.bib)}`;
      if (before.bib !== after?.bib) return `Crossing changed from ${rider(before.bib)} to ${rider(after?.bib)}`;
      return `Crossing updated for ${rider(after?.bib)}`;
    case 'ruling': return `Bib ${after?.bib}: ${ruling(before)} changed to ${ruling(after)}`;
    case 'gun_time':
      return before ? `Gun time changed from ${clock(Number(before.gun_ms))} to ${clock(Number(after?.gun_ms))}`
        : `Gun time set to ${clock(Number(after?.gun_ms))}`;
    case 'entry': {
      if (!before) return `Bib ${after?.bib} added to the start list`;
      if (!after) return `Bib ${before.bib} removed from the start list`;
      const parts = [
        before.bib !== after.bib && `bib changed to ${after.bib}`,
        before.race_id !== after.race_id && 'moved to another wave',
        before.race_id === after.race_id && before.category_id !== after.category_id && 'moved to another category',
        before.rider_id !== after.rider_id && 'given to another rider',
        before.team !== after.team && `team changed from ${before.team ?? 'none'} to ${after.team ?? 'none'}`,
      ].filter(Boolean);
      return `Bib ${before.bib}: ${parts.join(', ') || 'start list entry updated'}`;
    }
    case 'rider': {
      const parts = [
        before?.name !== after?.name && `name changed from ${before?.name} to ${after?.name}`,
        before?.hidden !== after?.hidden && (after?.hidden ? 'hidden from public results' : 'shown in public results again'),
      ].filter(Boolean);
      return `Bib ${after?.bib}: ${parts.join(', ')}`;
    }
    default: return 'Results changed';
  }
}
