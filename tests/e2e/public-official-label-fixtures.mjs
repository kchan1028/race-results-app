// Fixture reads for the public label pages. The real read is covered with the database.
export const ids = {
  eventId: '20000000-0000-4000-8000-0000000000e1',
  quietEventId: '20000000-0000-4000-8000-0000000000e2',
  pendingWaveId: '20000000-0000-4000-8000-0000000000a1',
  provisionalWaveId: '20000000-0000-4000-8000-0000000000a2',
  officialWaveId: '20000000-0000-4000-8000-0000000000a3',
  seriesId: '20000000-0000-4000-8000-0000000000b1',
  categoryId: '20000000-0000-4000-8000-0000000000c1',
};

const category = { id: ids.categoryId, name: 'Women 35-44' };

const event = {
  id: ids.eventId,
  name: 'Harbour Crit',
  event_date: '2026-06-14',
  venue: 'Harbour Park',
  club: 'Fixture Club',
  discipline: 'criterium',
  timezone: 'America/Los_Angeles',
  series: { id: ids.seriesId, name: 'Fixture series' },
  waves: [
    { id: ids.pendingWaveId, name: 'Morning wave', scheduled_start_ms: Date.UTC(2026, 5, 14, 16), has_results: false, official: false, categories: [category] },
    { id: ids.provisionalWaveId, name: 'Afternoon wave', scheduled_start_ms: Date.UTC(2026, 5, 14, 18), has_results: true, official: false, categories: [category] },
    { id: ids.officialWaveId, name: 'Evening wave', scheduled_start_ms: Date.UTC(2026, 5, 14, 20), has_results: true, official: true, categories: [category] },
  ],
};

const row = {
  bib: 101, name: 'Fixture rider', team: 'Red team', place: 1, categoryId: ids.categoryId,
  status: 'OK', time: 5_000, gap: null, lapsDown: 0, laps: 1,
};

const quietEvent = {
  id: ids.quietEventId, name: 'Quiet Road Race', event_date: '2026-07-04', venue: 'Ridge Road',
  club: 'Fixture Club', discipline: 'road', has_results: false,
};

export async function publicEventSearch() {
  return {
    events: [
      { id: event.id, name: event.name, event_date: event.event_date, venue: event.venue, club: event.club, discipline: event.discipline, has_results: true },
      quietEvent,
    ],
    hasMore: false,
  };
}

export async function publicEvent(eventId) {
  return eventId === event.id ? event : null;
}

export async function publicWave(eventId, waveId) {
  if (eventId !== event.id) return null;
  const wave = event.waves.find(({ id }) => id === waveId);
  if (!wave) return null;
  return { event, wave, rows: wave.has_results ? [row] : null };
}

export async function publicSeries(seriesId) {
  if (seriesId !== ids.seriesId) return null;
  return {
    id: ids.seriesId,
    name: 'Fixture series',
    club: 'Fixture Club',
    events: [
      { id: event.id, name: event.name, event_date: event.event_date, venue: event.venue, discipline: event.discipline, points_multiplier: 2, has_results: true },
      { id: quietEvent.id, name: quietEvent.name, event_date: quietEvent.event_date, venue: quietEvent.venue, discipline: quietEvent.discipline, points_multiplier: 1, has_results: false },
    ],
    categories: [{ name: category.name, standings: [{ place: 1, points: 40, name: 'Fixture rider', team: 'Red team' }] }],
  };
}
