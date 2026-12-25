import { notFound } from 'next/navigation';
import { publicWave } from '../../../../../server/public-results';
import { uuid } from '../../../../../server/staff-session';
import { elapsedTime, EventDetails, ResultStatus, waveStatus } from '../../../event-display';

type PageProps = {
  params: Promise<{ eventId: string; waveId: string }>;
  searchParams: Promise<{ cat?: string; rider?: string }>;
};

export default async function RaceResultsPage({ params, searchParams }: PageProps) {
  const [{ eventId, waveId }, filters] = await Promise.all([params, searchParams]);
  if (!uuid.test(eventId) || !uuid.test(waveId)) notFound();
  const result = await publicWave(eventId, waveId);
  if (!result) notFound();
  const { event, wave, rows } = result;
  const selected = wave.categories.find(({ id }) => id === filters.cat) ?? wave.categories[0];
  const query = typeof filters.rider === 'string' ? filters.rider.trim().slice(0, 100) : '';
  const shown = rows?.filter((row) => row.categoryId === selected?.id
    && `${row.name} ${row.team ?? ''} ${row.bib}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <main className="public-page wide">
      <a className="public-back" href={`/e/${event.id}`}>← {event.name}</a>
      <header className="public-event-title"><h1>{wave.name}</h1><EventDetails event={event} /><ResultStatus status={rows === null ? 'pending' : waveStatus(wave)} /></header>
      {rows === null ? <p>Results will appear here when they’re available.</p> : <>
        {!wave.official && <p className="public-provisional">Placings may change after official review.</p>}
        <form className="event-search rider-search" role="search" aria-label="Find a rider">
          <div><label htmlFor="result-category">Category</label><select id="result-category" name="cat" defaultValue={selected?.id}>
            {wave.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select></div>
          <div><label htmlFor="result-rider">Find a rider</label><input id="result-rider" name="rider" type="search" maxLength={100} defaultValue={query} placeholder="Rider name, team or bib" /></div>
          <button>Apply filters</button>
        </form>
        <div className="public-finish-heading">
          <h2>Finish order</h2>
          <a className="public-download" href={`/e/${event.id}/${wave.id}/results.csv`}>Download results</a>
        </div>
        {shown?.length ? <table className="public-finish-order" aria-label={`Finish order for ${selected?.name}`}>
          <thead><tr><th scope="col">Place</th><th scope="col">Rider</th><th scope="col">Time</th></tr></thead>
          <tbody>{shown.map((row) => <tr key={row.bib}>
            <td><strong>{row.place ?? '—'}</strong></td>
            <td><strong>{row.name}</strong><span className="rider-detail">{row.team ? row.team + ' · ' : ''}Bib {row.bib}
              {row.lapsDown ? ` · ${row.lapsDown} down` : ''}</span></td>
            <td>{row.status === 'OK' ? elapsedTime(row.time) : row.status}
              {row.gap !== null && row.gap >= 0 && row.place !== 1 && <span className="rider-detail">+{elapsedTime(row.gap)}</span>}
            </td>
          </tr>)}</tbody>
        </table> : <p>No riders match this search.</p>}
      </>}
    </main>
  );
}
