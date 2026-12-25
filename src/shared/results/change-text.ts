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

const sourceNames: Record<string, string> = {
  timer: 'the timer', video: 'video', judge: 'the judge', radio: 'radio', starter_phone: 'the starter’s phone',
};

/** A ruling or gun time that changed in value, in where it came from, or in neither. */
function valueAndSource(before: ResultChange['before'], after: ResultChange['after'], unchanged: string, changed: string) {
  const name = (value: unknown) => sourceNames[String(value)] ?? value;
  const source = before && before.source !== after?.source && `source changed from ${name(before.source)} to ${name(after?.source)}`;
  if (changed) return source ? `${changed}, ${source}` : changed;
  return `${unchanged}, ${source || 'saved again'}`;
}

function ruling(value: ResultChange['before']) {
  const kind = String(value?.kind ?? 'clear');
  const name = rulingNames[kind] ?? kind;
  if (kind === 'laps_down') return `${value?.laps_down} ${value?.laps_down === 1 ? 'lap' : 'laps'} down`;
  if (kind === 'pulled') return `pulled on lap ${value?.pull_lap}, order ${value?.pull_order}`;
  if (kind === 'free_lap' && value?.free_lap_reason) return `free lap (${value.free_lap_reason})`;
  return name;
}

const rider = (bib: unknown) => bib == null ? 'an unknown rider' : `bib ${bib}`;

/** One logged change as a plain sentence. `clock` prints a time in the event's timezone, to the millisecond. */
export function describeChange({ action, before, after }: ResultChange, clock: (ms: number) => string) {
  const snapshot = (after ?? before)?.snapshot;
  const time = (ms: unknown) => ms == null ? 'no measured time' : clock(Number(ms));
  switch (action) {
    case 'released': return `Snapshot ${snapshot} released`;
    case 'withdrawn': return `Snapshot ${snapshot} withdrawn`;
    case 'approved': return `Snapshot ${snapshot} approved${after?.approval === 'automatic' ? ' automatically' : ''}`;
    case 'signed_off': return `Snapshot ${snapshot} signed off`;
    case 'reopened': return `Snapshot ${snapshot} reopened`;
    case 'crossing':
      if (!before) return `Crossing added for ${rider(after?.bib)}`;
      if (after?.deleted && !before.deleted) return `Crossing removed for ${rider(before.bib)}`;
      return `Crossing for ${rider(before.bib)}: ${[
        before.deleted && !after?.deleted && 'restored',
        before.bib !== after?.bib && `changed to ${rider(after?.bib)}`,
        before.crossed_at_ms !== after?.crossed_at_ms && `time changed from ${time(before.crossed_at_ms)} to ${time(after?.crossed_at_ms)}`,
        before.state !== after?.state && `marked ${after?.state}`,
        before.placed_before !== after?.placed_before && 'finish order changed',
        before.unresolved_sprint !== after?.unresolved_sprint && (after?.unresolved_sprint ? 'marked as an unresolved sprint' : 'sprint order settled'),
      ].filter(Boolean).join(', ') || 'saved again'}`;
    case 'ruling':
      return `Bib ${after?.bib}: ${valueAndSource(before, after, ruling(after),
        before && ruling(before) === ruling(after) ? '' : `${ruling(before)} changed to ${ruling(after)}`)}`;
    case 'gun_time':
      if (!before) return `Gun time set to ${time(after?.gun_ms)}`;
      return `Gun time ${valueAndSource(before, after, time(after?.gun_ms),
        before.gun_ms === after?.gun_ms ? '' : `changed from ${time(before.gun_ms)} to ${time(after?.gun_ms)}`)}`;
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
