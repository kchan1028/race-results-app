'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { browserSupabase } from '../../../../client/supabase';
import type { SeriesTieBreak } from '../../../../shared/engine/series-standings';
import { HelpFrame } from '../../../help/page-help';
import styles from './series-setup.module.css';

type Series = {
  id: string;
  name: string;
  version: number;
  points: { place: number; points: number }[];
  tie_breaks: SeriesTieBreak[];
  events: { id: string; multiplier: number }[];
};
type Club = {
  organization_id: string;
  organization_name: string;
  series: Series[];
  events: { id: string; name: string; event_date: string; series_id: string | null }[];
};

const tieBreakChoices: { rules: SeriesTieBreak[]; label: string }[] = [
  { rules: ['most wins', 'best last result'], label: 'Most wins, then best last result' },
  { rules: ['best last result', 'most wins'], label: 'Best last result, then most wins' },
  { rules: ['most wins'], label: 'Most wins' },
  { rules: ['best last result'], label: 'Best last result' },
  { rules: [], label: 'None: tied riders share a place' },
];

/** Reads "20, 17, 15" as the points for 1st, 2nd and 3rd, or null when any part is not a whole number in range. "10,000" is refused, not read as 10 and 0. */
function readPoints(text: string) {
  const parts = text.trim().replace(/,\s*$/, '').split(/\s*,\s*|\s+/);
  const points = parts.map(Number);
  const valid = parts.length <= 200 && parts.every((part) => /^(0|[1-9]\d{0,4})$/.test(part)) && points.every((value) => value <= 10_000);
  return valid ? points : null;
}

/** The points as typed text. A place with no stored points reads as 0, so later places keep their own points. */
function pointsText(points: Series['points']) {
  const byPlace = new Map(points.map((award) => [award.place, award.points]));
  const last = Math.max(0, ...byPlace.keys());
  return Array.from({ length: last }, (_, index) => byPlace.get(index + 1) ?? 0).join(', ');
}

export function SeriesSetup() {
  const client = browserSupabase();
  const [session, setSession] = useState<Session | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, next) => setSession(next)).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <HelpFrame page="series">
      <main>
        <h1>Series</h1>
        {!client ? <p>Series setup isn’t configured.</p>
          : session === undefined ? <p role="status">Checking staff sign-in…</p>
          : !session ? <p><Link href="/sign-in">Sign in to set up a series</Link></p>
          : <ManageSeries key={session.user.id} client={client} token={session.access_token} />}
      </main>
    </HelpFrame>
  );
}

function ManageSeries({ client, token }: { client: SupabaseClient; token: string }) {
  const [clubs, setClubs] = useState<Club[] | null>();
  const [clubId, setClubId] = useState('');
  // A new series gets its id here, so saving it again after a lost reply updates the same series.
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const [seriesId, setSeriesId] = useState<string>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const request = client.rpc('list_my_series_setup').setHeader('Authorization', `Bearer ${token}`);
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    return error ? null : data as Club[];
  }, [client, token]);

  useEffect(() => {
    const request = new AbortController();
    // A sign-in refresh loads again. Keep the first list, so it can't replace a form with unsaved edits.
    void load(request.signal).then((loaded) => { if (!request.signal.aborted) setClubs((current) => current === undefined ? loaded : current); });
    return () => request.abort();
  }, [load]);

  if (clubs === undefined) return <p role="status">Loading your series…</p>;
  if (!clubs) return <p role="alert">{message || 'Couldn’t load your series. Reload to try again.'}</p>;
  if (!clubs.length) return <p>You need event owner or club admin access to set up a series.</p>;
  const club = clubs.find(({ organization_id }) => organization_id === clubId) ?? clubs[0];
  const wanted = seriesId ?? club.series[0]?.id;
  const series = club.series.find(({ id }) => id === wanted);

  // A new draft gets a new id. The last one may already be saved, if only its reply was lost.
  function choose(nextClub: string, nextSeries?: string) {
    setClubId(nextClub);
    setSeriesId(nextSeries);
    setNewId(crypto.randomUUID());
    setMessage('');
  }

  async function saved(id: string) {
    const reloaded = await load();
    // Keep this club and series selected, even if the club list comes back in another order.
    setClubId(club.organization_id);
    setSeriesId(id);
    setMessage(reloaded ? 'Series saved.' : 'Series saved, but the list didn’t load. Reload the page to continue.');
    setClubs(reloaded);
  }

  return <>
    <div className="stack">
      {clubs.length > 1 && <>
        <label htmlFor="series-club">Club</label>
        <select id="series-club" disabled={pending} value={club.organization_id} onChange={(change) => choose(change.target.value)}>
          {clubs.map((item) => <option key={item.organization_id} value={item.organization_id}>{item.organization_name}</option>)}
        </select>
      </>}
      {club.series.length > 0 && <>
        <label htmlFor="your-series">Series to set up</label>
        <select id="your-series" disabled={pending} value={series?.id ?? ''} onChange={(change) => choose(club.organization_id, change.target.value)}>
          {club.series.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="">New series</option>
        </select>
      </>}
    </div>
    <SeriesForm key={`${club.organization_id}:${series?.id ?? newId}:${series?.version ?? 0}`} club={club} series={series} id={series?.id ?? newId}
      client={client} token={token} saved={saved} setMessage={setMessage} pending={pending} setPending={setPending} />
    <p role="status">{message}</p>
    {series && <p><a href={`/series/${series.id}/standings`}>View public standings</a>. They appear once an event in the series is published.</p>}
  </>;
}

function SeriesForm({ club, series, id, client, token, saved, setMessage, pending, setPending }: {
  club: Club;
  series: Series | undefined;
  id: string;
  client: SupabaseClient;
  token: string;
  saved: (id: string) => Promise<void>;
  setMessage: (message: string) => void;
  pending: boolean;
  setPending: (pending: boolean) => void;
}) {
  const [pointsError, setPointsError] = useState(false);
  const [chosen, setChosen] = useState(() => new Set(series?.events.map((event) => event.id)));
  const tieBreak = tieBreakChoices.findIndex(({ rules }) => rules.join() === (series?.tie_breaks ?? tieBreakChoices[0].rules).join());

  async function save(submitted: FormEvent<HTMLFormElement>) {
    submitted.preventDefault();
    const form = new FormData(submitted.currentTarget);
    const points = readPoints(String(form.get('points')));
    setPointsError(!points);
    setMessage('');
    if (!points) {
      submitted.currentTarget.querySelector<HTMLInputElement>('#series-points')?.focus();
      return;
    }
    setPending(true);
    try {
      const { error } = await client.rpc('save_series_setup', {
        target_organization: club.organization_id,
        target_series: id,
        series_name: String(form.get('name')).trim(),
        place_points: points,
        tie_break_rules: tieBreakChoices[Number(form.get('tie-break'))].rules,
        member_events: [...chosen].map((event) => ({ id: event, multiplier: Number(form.get(`multiplier-${event}`)) })),
        expected_version: series?.version ?? 0,
      }).setHeader('Authorization', `Bearer ${token}`);
      if (error?.code === 'P0016') {
        setMessage('This series changed after you opened it. Reload the page, then make your change again.');
      } else if (error?.code === '23505') {
        setMessage('One of these events is already in another series. Reload the page, then choose again.');
      } else if (error) {
        throw error;
      } else {
        await saved(id);
      }
    } catch {
      setMessage('Couldn’t confirm the save. Check your connection and save again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form className={`stack ${styles.panel}`} onSubmit={save}>
      <label htmlFor="series-name">Series name</label>
      <input id="series-name" name="name" required pattern=".*\S.*" maxLength={200} defaultValue={series?.name} disabled={pending} />

      <label htmlFor="series-points">Points for each place</label>
      <input id="series-points" name="points" required inputMode="text" autoComplete="off" defaultValue={series && pointsText(series.points)}
        aria-invalid={pointsError} aria-describedby={pointsError ? 'series-points-hint series-points-error' : 'series-points-hint'} disabled={pending} />
      <p className="hint" id="series-points-hint">Start with 1st place and separate each with a comma, such as 20, 17, 15.</p>
      {pointsError && <p role="alert" id="series-points-error">Error: enter whole numbers from 0 to 10000, separated by commas.</p>}

      <label htmlFor="series-tie-break">Break ties by</label>
      <select id="series-tie-break" name="tie-break" defaultValue={tieBreak} disabled={pending}>
        {tieBreakChoices.map(({ label }, index) => <option key={label} value={index}>{label}</option>)}
      </select>

      <fieldset disabled={pending}>
        <legend>Events in this series</legend>
        {club.events.map((event) => {
          const taken = event.series_id !== null && event.series_id !== series?.id;
          return <div className={styles.event} key={event.id}>
            <label className={styles.choice}>
              <input type="checkbox" checked={chosen.has(event.id)} disabled={taken} onChange={(change) => {
                const next = new Set(chosen);
                if (change.target.checked) next.add(event.id);
                else next.delete(event.id);
                setChosen(next);
              }} />
              <span>{event.name}<small>{event.event_date}{taken && ' · In another series'}</small></span>
            </label>
            {chosen.has(event.id) && <label className={styles.multiplier}>
              <span>Points ×</span>
              <input name={`multiplier-${event.id}`} type="number" required min={1} max={10} step={1} aria-label={`Points multiplier for ${event.name}`}
                defaultValue={series?.events.find((item) => item.id === event.id)?.multiplier ?? 1} />
            </label>}
          </div>;
        })}
        {!club.events.length && <p>No events yet. <Link href="/admin/events/new">Create an event</Link></p>}
      </fieldset>
      <button disabled={pending}>{pending ? 'Saving…' : 'Save series'}</button>
    </form>
  );
}
