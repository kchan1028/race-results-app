import 'server-only';

import { withFreezeTransaction } from './freeze-database';
import { scoreWaveSnapshot } from './prepare-wave-freeze';

export type PublicEvent = {
  id: string;
  name: string;
  event_date: string;
  venue: string;
  club: string;
  discipline: 'road' | 'criterium';
};

type Category = { id: string; name: string };
type Wave = { id: string; name: string; scheduled_start_ms: number; has_results: boolean; categories: Category[] };
type EventDetail = PublicEvent & { timezone: string; waves: Wave[] };
type PublicRider = { bib: number; name: string; team: string | null };
type Snapshot = Parameters<typeof scoreWaveSnapshot>[0];

const pageSize = 30;

export async function publicEventSearch(query: string, year: number | null, discipline: string | null, page: number) {
  return withFreezeTransaction(async (client) => {
    const { rows } = await client.query<PublicEvent & { has_results: boolean }>(
      'select id, name, event_date::text, venue, club, discipline, has_results from timing_private.list_public_events($1, $2, $3, $4)',
      [query, year, discipline, (page - 1) * pageSize],
    );
    return { events: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
  });
}

export async function publicEvent(eventId: string) {
  return withFreezeTransaction(async (client) => {
    const { rows } = await client.query<{ event: EventDetail | null }>(
      'select timing_private.read_public_event($1) as event', [eventId],
    );
    return rows[0].event;
  });
}

export async function publicWave(eventId: string, waveId: string) {
  return withFreezeTransaction(async (client) => {
    const { rows: [{ event }] } = await client.query<{ event: EventDetail | null }>(
      'select timing_private.read_public_event($1) as event', [eventId],
    );
    const wave = event?.waves.find(({ id }) => id === waveId);
    if (!event || !wave) return null;
    if (!wave.has_results) return { event, wave, rows: null };

    const { rows: [{ result }] } = await client.query<{ result: { snapshot: Snapshot; roster: PublicRider[] } | null }>(
      'select timing_private.read_public_result($1, $2) as result', [eventId, waveId],
    );
    if (!result) return { event, wave, rows: null };
    const scored = scoreWaveSnapshot(result.snapshot);
    if (scored.status !== 'replayed') return { event, wave, rows: null };

    const roster = new Map(result.roster.map((rider) => [rider.bib, rider]));
    const lapCount = scored.snapshot.lapCount;
    const publicRows = scored.results.flatMap((row) => {
      const rider = roster.get(row.bib);
      if (!rider) return [];
      return [{
        ...rider, place: row.place, categoryId: row.categoryId, status: row.status,
        time: 'groupElapsedMs' in row ? row.groupElapsedMs : row.elapsedMs,
        gap: 'gapMs' in row ? row.gapMs : null,
        lapsDown: row.lapsDown,
        laps: lapCount !== null && row.lapsDown !== null ? lapCount - row.lapsDown : null,
      }];
    });
    return { event, wave, rows: publicRows };
  });
}
