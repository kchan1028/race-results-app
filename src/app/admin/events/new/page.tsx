'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { browserSupabase } from '../../../../client/supabase';
import { parseCsv } from '../../../../shared/import/csv';
import { glossary } from '../../../../content/help';
import { HelpTerm } from '../../../help/help-term';
import { HelpFrame } from '../../../help/page-help';
import styles from './event-setup.module.css';

const headings = ['Wave', 'Start', 'Laps', 'Distance metres', 'Categories'];
const timeZones = [
  ['America/Los_Angeles', 'Pacific'],
  ['America/Denver', 'Mountain'],
  ['America/Chicago', 'Central'],
  ['America/New_York', 'Eastern'],
  ['America/Phoenix', 'Arizona'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
] as const;
type Wave = { name: string; start: string; laps: string; distance: string; categories: string[] };
type Organization = { id: string; name: string };
type Creation = Record<string, unknown>;

const blankWave = (): Wave => ({ name: '', start: '', laps: '', distance: '', categories: [''] });

export default function NewEventPage() {
  const client = browserSupabase();
  const [session, setSession] = useState<Session | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, next) => setSession(next)).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <HelpFrame page="createEvent">
      <main>
        <h1 id="create-event-heading">Create an event</h1>
        {!client ? <p>Event setup isn’t configured.</p>
          : session === undefined ? <p role="status">Checking staff sign-in…</p>
          : !session ? <p><Link href="/sign-in">Sign in to create an event</Link></p>
          : <EventForm key={session.user.id} client={client} token={session.access_token} />}
      </main>
    </HelpFrame>
  );
}

function EventForm({ client, token }: { client: SupabaseClient; token: string }) {
  const [organizations, setOrganizations] = useState<Organization[]>();
  const [discipline, setDiscipline] = useState('criterium');
  const [fields, setFields] = useState<Wave[]>([blankWave()]);
  const [message, setMessage] = useState('');
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState<Creation>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const writing = useRef(false);
  const road = discipline === 'road';
  const locked = !!pending || reading;

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      const { data, error } = await client.rpc('list_my_event_setup_organizations')
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(request.signal);
      if (request.signal.aborted) return;
      setOrganizations(data ?? []);
      if (error) setMessage('Couldn’t load your organizations. Reload the page to try again.');
    })();
    return () => request.abort();
  }, [client, token]);

  function changeWave(index: number, patch: Partial<Wave>) {
    setFields((current) => current.map((wave, position) => position === index ? { ...wave, ...patch } : wave));
  }

  async function loadFields(file: File) {
    setReading(true);
    setMessage('');
    try {
      const [header, ...rows] = parseCsv(await file.text());
      if (header?.cells.map((cell) => cell.trim().toLowerCase()).join(',') !== headings.join(',').toLowerCase() || !rows.length) {
        throw new Error('Use the listed headings and include at least one start wave.');
      }
      const loaded = rows.map(({ row, cells }) => {
        if (cells.length !== headings.length) throw new Error(`Row ${row} needs five columns.`);
        const [name, start, laps, distance, listed] = cells.map((cell) => cell.trim());
        const categories = listed.split('|').map((item) => item.trim()).filter(Boolean);
        return { name, start: start.slice(0, 5), laps, distance, categories: categories.length ? categories : [''] };
      });
      if (loaded.every((wave) => wave.laps && !wave.distance)) setDiscipline('criterium');
      else if (loaded.every((wave) => wave.distance && !wave.laps)) setDiscipline('road');
      setFields(loaded);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Couldn’t read the spreadsheet.');
    } finally {
      setReading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writing.current || reading) return;
    if (!event.currentTarget.reportValidity()) return;
    const data = new FormData(event.currentTarget);
    const chosen = String(data.get('discipline'));
    const request = pending ?? {
      target_organization: data.get('organization'), new_event_id: crypto.randomUUID(),
      event_name: data.get('name'), event_day: data.get('date'), event_venue: data.get('venue'),
      event_timezone: data.get('timezone'), event_discipline: chosen,
      waves: fields.map(({ categories, laps, distance, start, ...field }) => ({
        ...field, start: start.slice(0, 5),
        laps: chosen === 'criterium' ? (laps || null) : null,
        distance: chosen === 'road' ? (distance || null) : null,
        categories: categories.map((name) => name.trim()).filter(Boolean),
      })),
    };
    writing.current = true;
    setPending(request);
    setSaving(true);
    setMessage('');
    try {
      const { data: id, error } = await client.rpc('create_organized_event', request)
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(AbortSignal.timeout(15_000));
      if (!error && typeof id === 'string') setSaved(id);
      else if (error?.code && /^[0-9A-Z]{5}$/.test(error.code)) {
        setPending(undefined);
        setMessage(error.code === '22023' || error.code === '42501'
          ? error.message : 'Error: each start wave needs a name, a start time, at least one category, and laps for a criterium or a distance for a road race.');
      } else setMessage('Couldn’t confirm the save. Retry to check the same event.');
    } catch {
      setMessage('Couldn’t confirm the save. Retry to check the same event.');
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  if (saved) return <p role="status">Event created. <Link href={`/admin/import?event=${saved}`}>Import riders</Link> · <Link href={`/admin/events/visibility?event=${saved}`}>Manage visibility</Link></p>;
  if (!organizations) return <p role="status">Loading organizations…</p>;
  if (!organizations.length) return <p role="status">{message || 'You aren’t assigned to create events for an organization.'}</p>;

  return (
    <form className="stack" aria-labelledby="create-event-heading" onSubmit={save}>
      <p className={styles.lead}>
        Name the race day, then add each start <HelpTerm entry={glossary.wave}>wave</HelpTerm>. <HelpTerm entry={glossary.category}>Categories</HelpTerm> that start together belong on the same wave.
      </p>
      <fieldset className={`${styles.day} stack`} disabled={locked}>
        <legend>Race day</legend>
        {organizations.length === 1
          ? <>
            <p className={styles.club}>{organizations[0].name}</p>
            <input type="hidden" name="organization" value={organizations[0].id} />
          </>
          : <>
            <label htmlFor="organization">Club</label>
            <select id="organization" name="organization" autoComplete="organization" required>
              {organizations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </>}
        <label htmlFor="event-name">Event name</label>
        <input id="event-name" name="name" autoComplete="off" required />
        <label htmlFor="event-date">Event date</label>
        <input id="event-date" name="date" type="date" required />
        <label htmlFor="event-venue">Venue</label>
        <input id="event-venue" name="venue" autoComplete="off" required />
        <label htmlFor="discipline">Discipline</label>
        <select id="discipline" name="discipline" value={discipline} onChange={(event) => setDiscipline(event.target.value)}>
          <option value="criterium">Criterium</option>
          <option value="road">Road race</option>
        </select>
        <label htmlFor="event-timezone">Time zone</label>
        <select id="event-timezone" name="timezone" defaultValue="America/Los_Angeles" required>
          {timeZones.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </fieldset>
      <fieldset className={`${styles.waves} stack`} disabled={locked}>
        <legend>Start waves</legend>
        <p id="wave-help" className={styles.hint}>
          {road
            ? 'Each wave needs a name, a start time, the distance in metres, and at least one category.'
            : 'Each wave needs a name, a start time, the number of laps, and at least one category.'}
        </p>
        {fields.map((field, index) => (
          <fieldset key={index} className={`${styles.wave} stack`} aria-describedby="wave-help">
            <legend>Start wave {index + 1}</legend>
            <label htmlFor={`name-${index}`}>Wave name</label>
            <input id={`name-${index}`} required value={field.name} onChange={(event) => changeWave(index, { name: event.target.value })} />
            <label htmlFor={`start-${index}`}>Start time</label>
            <input id={`start-${index}`} type="time" step={60} required value={field.start}
              onChange={(event) => changeWave(index, { start: event.target.value.slice(0, 5) })} />
            {road
              ? <>
                <label htmlFor={`distance-${index}`}>Distance in metres</label>
                <input id={`distance-${index}`} type="number" min={1} inputMode="numeric" required value={field.distance}
                  onChange={(event) => changeWave(index, { distance: event.target.value })} />
              </>
              : <>
                <label htmlFor={`laps-${index}`}>Laps</label>
                <input id={`laps-${index}`} type="number" min={1} inputMode="numeric" required value={field.laps}
                  onChange={(event) => changeWave(index, { laps: event.target.value })} />
              </>}
            {field.categories.map((category, place) => (
              <div className="stack" key={place}>
                <label htmlFor={`category-${index}-${place}`}>{place === 0 ? 'Category' : `Category ${place + 1}`}</label>
                <input id={`category-${index}-${place}`} required={place === 0} value={category}
                  onChange={(event) => changeWave(index, {
                    categories: field.categories.map((name, spot) => spot === place ? event.target.value : name),
                  })} />
                {place > 0 && <button type="button" className="secondary"
                  onClick={() => changeWave(index, { categories: field.categories.filter((_name, spot) => spot !== place) })}>
                  Remove category {place + 1}
                </button>}
              </div>
            ))}
            <button type="button" className="secondary"
              onClick={() => changeWave(index, { categories: [...field.categories, ''] })}>Add a category</button>
            {fields.length > 1 && <button type="button" className="secondary"
              onClick={() => setFields((current) => current.filter((_wave, position) => position !== index))}>
              Remove start wave {index + 1}
            </button>}
          </fieldset>
        ))}
        <button type="button" className="secondary" onClick={() => setFields((current) => [...current, blankWave()])}>Add a start wave</button>
        <details className={styles.sheet}>
          <summary className={styles.summary}><span>Load waves from a spreadsheet</span></summary>
          <div className="stack">
            <label htmlFor="field-csv">Spreadsheet file</label>
            <input id="field-csv" type="file" accept=".csv,text/csv" aria-describedby="csv-format" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void loadFields(file);
            }} />
            <p id="csv-format" className={styles.hint}>Headings, in order: {headings.join(', ')}. Separate categories with |. Loading a file replaces the waves below.</p>
          </div>
        </details>
      </fieldset>
      <button disabled={saving || reading}>{saving ? 'Creating…' : pending ? 'Retry event creation' : 'Create event'}</button>
      <p role="status">{reading ? 'Reading the spreadsheet…' : message}</p>
      <p><Link href="/admin/events/visibility">Manage event visibility</Link></p>
    </form>
  );
}
