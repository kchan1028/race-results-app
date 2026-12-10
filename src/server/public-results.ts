import 'server-only';

import { withFreezeTransaction } from './freeze-database';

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
