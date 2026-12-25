import { publicEventSearch } from '../../server/public-results';
import { eventDate, ResultStatus } from './event-display';

export type EventFilters = { q?: string; year?: string; discipline?: string; page?: string };
const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

export async function EventDirectory({ searchParams, path }: {
  searchParams: Promise<EventFilters>;
  path: '/' | '/events';
}) {
  const filters = await searchParams;
  const query = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : '';
  const year = typeof filters.year === 'string' && /^[1-9][0-9]{3}$/.test(filters.year) ? filters.year : '';
  const discipline = filters.discipline === 'road' || filters.discipline === 'criterium' ? filters.discipline : '';
  const page = typeof filters.page === 'string' && /^[1-9][0-9]{0,5}$/.test(filters.page) ? Number(filters.page) : 1;
  const results = await publicEventSearch(query, year ? Number(year) : null, discipline || null, page)
    .catch((error: unknown) => {
      if (process.env.RACE_FREEZE_DATABASE_URL) console.error('Unable to load public events', error);
      return null;
    });

  function pageLink(number: number) {
    return path + '?' + new URLSearchParams({ q: query, year, discipline, page: String(number) });
  }

  return (
    <>
      <form className="event-search" action={path} role="search" aria-label="Find events">
        <div><label htmlFor="event-search">Search events</label><input id="event-search" name="q" type="search" maxLength={100} defaultValue={query} placeholder="Event name, city or club" /></div>
        <div><label htmlFor="event-year">Year</label><input id="event-year" name="year" type="number" min={1000} max={9999} defaultValue={year} placeholder="All years" /></div>
        <div><label htmlFor="event-discipline">Discipline</label><select id="event-discipline" name="discipline" defaultValue={discipline}>
          <option value="">All disciplines</option><option value="road">Road</option><option value="criterium">Criterium</option>
        </select></div>
        <button>Search</button>
      </form>
      <h2>Events</h2>
      {!results && <p>Couldn’t load events. Try searching again in a moment.</p>}
      {results?.events.length === 0 && <p>{query || year || discipline || page > 1
        ? 'No events match. Try another search or change a filter.'
        : 'No events have been published yet.'}</p>}
      {!!results?.events.length && <ul role="list" className="link-rows directory-list">
        {results.events.map((event) => {
          const date = eventDate(event.event_date);
          return <li key={event.id}><a className="directory-event" href={`/e/${event.id}`}>
            <time dateTime={event.event_date} className="directory-date" aria-label={date.toISOString().slice(0, 10)}>
              <small aria-hidden="true">{month.format(date)}</small><strong aria-hidden="true">{date.getUTCDate()}</strong>
            </time>
            <span><strong className="destination-name">{event.name}</strong><span className="event-meta">
              {event.venue} · {event.discipline === 'road' ? 'Road' : 'Criterium'} · {date.getUTCFullYear()}
            </span></span>
            <ResultStatus status={event.has_results ? 'available' : 'pending'} />
          </a></li>;
        })}
      </ul>}
      {results && (page > 1 || results.hasMore) && <nav className="row directory-pages" aria-label="Event pages">
        {page > 1 && <a href={pageLink(page - 1)}>Previous page</a>}
        {results.hasMore && <a href={pageLink(page + 1)}>Next page</a>}
      </nav>}
    </>
  );
}
