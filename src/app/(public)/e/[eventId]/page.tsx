import { notFound } from 'next/navigation';
import { publicEvent } from '../../../../server/public-results';
import { uuid } from '../../../../server/staff-session';
import { EventDetails, ResultStatus, waveStatus } from '../../event-display';

export default async function EventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  if (!uuid.test(eventId)) notFound();
  const event = await publicEvent(eventId);
  if (!event) notFound();
  const start = new Intl.DateTimeFormat('en-US', { timeStyle: 'short', timeZone: event.timezone });

  return (
    <main className="public-page wide">
      <a className="public-back" href="/events">← All events</a>
      <header className="public-event-title"><h1>{event.name}</h1><EventDetails event={event} /><p className="event-meta">Hosted by {event.club}</p></header>
      {event.series && <p>Part of {event.series.name}. <a className="public-download" href={`/series/${event.series.id}/standings`}>See series standings</a></p>}
      <h2>Race results</h2>
      {event.waves.length ? <ul role="list" className="link-rows directory-list">
        {event.waves.map((wave) => <li key={wave.id}><a className="directory-wave" href={`/e/${event.id}/${wave.id}`}>
          <span><strong className="destination-name">{wave.name}</strong><span className="event-meta">
            {start.format(wave.scheduled_start_ms)} · {wave.categories.map(({ name }) => name).join(' · ')}
          </span></span>
          <ResultStatus status={waveStatus(wave)} />
        </a></li>)}
      </ul> : <p>No races scheduled.</p>}
    </main>
  );
}
