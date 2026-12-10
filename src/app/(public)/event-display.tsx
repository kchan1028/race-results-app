import type { PublicEvent } from '../../server/public-results';

export function eventDate(date: string) {
  return new Date(date + 'T12:00:00Z');
}

const longDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function EventDetails({ event }: { event: PublicEvent }) {
  return <p className="event-meta">{longDate.format(eventDate(event.event_date))} · {event.venue} · {event.discipline === 'road' ? 'Road' : 'Criterium'}</p>;
}

export function ResultStatus({ available }: { available: boolean }) {
  return <span className="result-tag" data-published={available}>{available ? 'Provisional results' : 'Results pending'}</span>;
}

export function elapsedTime(milliseconds: number | null) {
  if (milliseconds === null) return '—';
  const seconds = Math.floor(milliseconds / 1_000);
  return `${Math.floor(seconds / 3_600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
