import { notFound } from 'next/navigation';
import { publicSeries } from '../../../../../server/public-results';
import { uuid } from '../../../../../server/staff-session';
import { EventDetails, ResultStatus } from '../../../event-display';

type PageProps = {
  params: Promise<{ seriesId: string }>;
  searchParams: Promise<{ cat?: string; rider?: string }>;
};

export default async function SeriesStandingsPage({ params, searchParams }: PageProps) {
  const [{ seriesId }, filters] = await Promise.all([params, searchParams]);
  if (!uuid.test(seriesId)) notFound();
  const series = await publicSeries(seriesId);
  if (!series) notFound();
  const { categories, events } = series;
  // A category has a different ID at each event, so the link names it.
  const asked = typeof filters.cat === 'string' ? filters.cat.trim().toLowerCase() : '';
  const selected = categories.find(({ name }) => name.toLowerCase() === asked) ?? categories[0];
  const query = typeof filters.rider === 'string' ? filters.rider.trim().slice(0, 100) : '';
  const shown = selected?.standings.filter(({ name, team }) =>
    `${name} ${team ?? ''}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <main className="public-page wide">
      <a className="public-back" href="/events">← All events</a>
      <header className="public-event-title">
        <h1>{series.name}</h1>
        <p className="event-meta">Hosted by {series.club}</p>
        {selected && <span className="result-tag" data-status="provisional">Provisional standings</span>}
      </header>
      {!selected ? <p>Standings will appear here when results are released.</p> : <>
        <p className="public-provisional">Points come from released results and may change after official review.</p>
        <form className="event-search rider-search" role="search" aria-label="Find a rider">
          <div><label htmlFor="standings-category">Category</label><select id="standings-category" name="cat" defaultValue={selected.name}>
            {categories.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </select></div>
          <div><label htmlFor="standings-rider">Find a rider</label><input id="standings-rider" name="rider" type="search" maxLength={100} defaultValue={query} placeholder="Rider name or team" /></div>
          <button>Apply filters</button>
        </form>
        <h2>Standings</h2>
        {shown?.length ? <table className="public-finish-order" aria-label={`Standings for ${selected.name}`}>
          <thead><tr><th scope="col">Place</th><th scope="col">Rider</th><th scope="col">Points</th></tr></thead>
          <tbody>{shown.map((row, index) => <tr key={index}>
            <td><strong>{row.place}</strong></td>
            <td><strong>{row.name}</strong>{row.team && <span className="rider-detail">{row.team}</span>}</td>
            <td>{row.points}</td>
          </tr>)}</tbody>
        </table> : <p>No riders match this search.</p>}
      </>}
      <h2>Events in this series</h2>
      <ul role="list" className="link-rows directory-list">
        {events.map((event) => <li key={event.id}><a className="directory-wave" href={`/e/${event.id}`}>
          <div><strong className="destination-name">{event.name}</strong>
            <EventDetails event={event} />
            {event.points_multiplier > 1 && <span className="event-meta">{event.points_multiplier}× points</span>}
          </div>
          <ResultStatus status={event.has_results ? 'available' : 'pending'} />
        </a></li>)}
      </ul>
    </main>
  );
}
