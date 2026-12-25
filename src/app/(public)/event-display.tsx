import type { PublicEvent } from '../../server/public-results';
import { resultClock } from '../../shared/results/clock';

export function eventDate(date: string) {
  return new Date(date + 'T12:00:00Z');
}

const longDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function EventDetails({ event }: { event: Pick<PublicEvent, 'event_date' | 'venue' | 'discipline'> }) {
  return <p className="event-meta">{longDate.format(eventDate(event.event_date))} · {event.venue} · {event.discipline === 'road' ? 'Road' : 'Criterium'}</p>;
}

const resultLabels = {
  pending: 'Results pending',
  /** An event with some results out. Its waves can differ, so each wave says whether it is official. */
  available: 'Results available',
  provisional: 'Provisional results',
  official: 'Official results',
};

export function ResultStatus({ status }: { status: keyof typeof resultLabels }) {
  return <span className="result-tag" data-status={status}>{resultLabels[status]}</span>;
}

export function waveStatus(wave: { has_results: boolean; official: boolean }) {
  return wave.official ? 'official' : wave.has_results ? 'provisional' : 'pending';
}

export function elapsedTime(milliseconds: number | null) {
  if (milliseconds === null) return '—';
  return resultClock(milliseconds);
}
