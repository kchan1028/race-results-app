'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { browserSupabase } from '../../../../client/supabase';
import { glossary } from '../../../../content/help';
import { parseCsv } from '../../../../shared/import/csv';
import { HelpTerm } from '../../../help/help-term';
import { HelpFrame } from '../../../help/page-help';

const blankField = { name: '', start: '', laps: '', distance: '', categories: '' };
const headings = ['Wave', 'Start', 'Laps', 'Distance metres', 'Categories'];
type Field = typeof blankField;
type Organization = { id: string; name: string };
type Creation = Record<string, unknown>;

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
        <h1>Create an event</h1>
        {session && <p><Link href="/admin/events/visibility">Manage event visibility</Link></p>}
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
  const [fields, setFields] = useState<Field[]>([blankField]);
  const [message, setMessage] = useState('');
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState<Creation>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const writing = useRef(false);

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

  async function loadFields(file: File) {
    setReading(true);
    setMessage('');
    try {
      const [header, ...rows] = parseCsv(await file.text());
      if (header?.cells.map((cell) => cell.trim().toLowerCase()).join(',') !== headings.join(',').toLowerCase() || !rows.length) {
        throw new Error('Use the listed CSV headings and include at least one field.');
      }
      setFields(rows.map(({ row, cells }) => {
        if (cells.length !== headings.length) throw new Error(`Row ${row} needs five columns.`);
        const [name, start, laps, distance, categories] = cells.map((cell) => cell.trim());
        return { name, start, laps, distance, categories };
      }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Couldn’t read the field CSV.');
    } finally {
      setReading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writing.current || reading) return;
    const data = new FormData(event.currentTarget);
    const request = pending ?? {
      target_organization: data.get('organization'), new_event_id: crypto.randomUUID(),
      event_name: data.get('name'), event_day: data.get('date'), event_venue: data.get('venue'),
      event_timezone: data.get('timezone'), event_discipline: data.get('discipline'),
      waves: fields.map(({ categories, laps, distance, ...field }) => ({
        ...field, laps: laps || null, distance: distance || null, categories: categories.split('|').map((name) => name.trim()),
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
          ? error.message : 'Check the event details and enter laps or distance for each field.');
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
    <form className="stack" onSubmit={save}>
      <fieldset className="stack" disabled={!!pending || reading} style={{ minInlineSize: 0, padding: 0, border: 0 }}>
        <label htmlFor="organization">Organization</label>
        <select id="organization" name="organization" required>
          {organizations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        <label htmlFor="event-name">Event name</label><input id="event-name" name="name" required />
        <label htmlFor="event-date">Event date</label><input id="event-date" name="date" type="date" required />
        <label htmlFor="event-venue">Venue</label><input id="event-venue" name="venue" required />
        <label htmlFor="event-timezone">Time zone</label><input id="event-timezone" name="timezone" defaultValue="America/Los_Angeles" required />
        <label htmlFor="discipline">Discipline</label>
        <select id="discipline" name="discipline"><option value="criterium">Criterium</option><option value="road">Road</option></select>
        <h2>Fields</h2>
        <p id="field-format">Use local start times in 24-hour format. Enter laps or distance for each <HelpTerm entry={glossary.wave}>wave</HelpTerm>. Separate <HelpTerm entry={glossary.category}>categories</HelpTerm> with |.</p>
        <label htmlFor="field-csv">Load fields from CSV</label>
        <input id="field-csv" type="file" accept=".csv,text/csv" aria-describedby="csv-format" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void loadFields(file);
        }} />
        <p id="csv-format">Use these CSV headings in order. {headings.join(', ')}. Loading a CSV replaces the fields below.</p>
        {fields.map((field, index) => (
          <div key={index} className="stack" role="group" aria-label={`Field ${index + 1}`} aria-describedby="field-format">
            {([['name', 'Wave name'], ['start', 'Start time'], ['laps', 'Laps'], ['distance', 'Distance in metres'],
              ['categories', 'Categories']] as const).map(([key, label]) => (
              <div className="stack" key={key}>
                <label htmlFor={`${key}-${index}`}>{label}</label>
                <input id={`${key}-${index}`} type={key === 'laps' || key === 'distance' ? 'number' : 'text'}
                  min={key === 'laps' || key === 'distance' ? 1 : undefined}
                  required={key === 'name' || key === 'start' || key === 'categories'} value={field[key]}
                  onChange={(event) => setFields(fields.map((item, position) => position === index
                    ? { ...item, [key]: event.target.value } : item))} />
              </div>
            ))}
            {fields.length > 1 && <button type="button" className="secondary"
              onClick={() => setFields(fields.filter((_field, position) => position !== index))}>Remove field {index + 1}</button>}
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setFields([...fields, blankField])}>Add a field</button>
      </fieldset>
      <button disabled={saving || reading}>{saving ? 'Creating…' : pending ? 'Retry event creation' : 'Create event'}</button>
      <p role="status">{reading ? 'Reading fields…' : message}</p>
    </form>
  );
}
