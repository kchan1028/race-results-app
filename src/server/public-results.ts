import 'server-only';

import { withFreezeTransaction } from './freeze-database';
import { scoreWaveSnapshot } from './prepare-wave-freeze';
import { computeSeriesStandings, type SeriesTieBreak } from '../shared/engine/series-standings';

export type PublicEvent = {
  id: string;
  name: string;
  event_date: string;
  venue: string;
  club: string;
  discipline: 'road' | 'criterium';
};

type Category = { id: string; name: string };
type Wave = { id: string; name: string; scheduled_start_ms: number; has_results: boolean; official: boolean; categories: Category[] };
type EventDetail = PublicEvent & { timezone: string; waves: Wave[]; series: { id: string; name: string } | null };
type PublicRider = { bib: number; name: string; team: string | null };
type Snapshot = Parameters<typeof scoreWaveSnapshot>[0];

type SeriesRead = {
  id: string;
  name: string;
  club: string;
  points: { place: number; points: number }[];
  tie_breaks: SeriesTieBreak[];
  events: (Omit<PublicEvent, 'club'> & {
    points_multiplier: number;
    waves: {
      snapshot: Snapshot;
      categories: Category[];
      riders: { bib: number; rider_id: string; name: string | null; team: string | null }[];
    }[];
  })[];
};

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

/** A series with its provisional standings, worked out from released results on every request. */
export async function publicSeries(seriesId: string) {
  return withFreezeTransaction(async (client) => {
    const { rows: [{ series }] } = await client.query<{ series: SeriesRead | null }>(
      'select timing_private.read_public_series($1) as series', [seriesId],
    );
    if (!series) return null;

    // Events come oldest first, so the name and team kept are the rider's latest.
    const people = new Map<string, { name: string | null; team: string | null }>();
    const scoredEvents = series.events.map((event) => ({
      eventId: event.id,
      pointsMultiplier: event.points_multiplier,
      results: event.waves.flatMap((wave) => {
        const scored = scoreWaveSnapshot(wave.snapshot);
        // Standings that quietly left out a wave would be wrong, so show the error page instead.
        if (scored.status !== 'replayed') throw new Error('A released result in this series cannot be scored');
        const riders = new Map(wave.riders.map((rider) => [rider.bib, rider]));
        const categories = new Map(wave.categories.map(({ id, name }) => [id, name]));
        return scored.results.map(({ bib, categoryId, place }) => {
          const rider = riders.get(bib);
          const category = categories.get(categoryId);
          if (!rider || category === undefined) throw new Error('A released result in this series has no rider or category');
          people.set(rider.rider_id, { name: rider.name, team: rider.team });
          return { riderId: rider.rider_id, category, place };
        });
      }),
    }));

    const standings = computeSeriesStandings({
      pointsByPlace: new Map(series.points.map(({ place, points }) => [place, points])),
      tieBreaks: series.tie_breaks,
      events: scoredEvents,
    });
    return {
      id: series.id, name: series.name, club: series.club,
      events: series.events.map(({ waves, ...event }) => ({ ...event, has_results: waves.length > 0 })),
      // A hidden rider is left out, and the riders below keep their places, as on the result pages.
      categories: standings.map(({ category, standings: riders }) => ({
        name: category,
        standings: riders.flatMap(({ riderId, place, points }) => {
          const person = people.get(riderId);
          return person?.name ? [{ place, points, name: person.name, team: person.team }] : [];
        }),
      })),
    };
  });
}
