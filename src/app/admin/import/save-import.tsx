import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { signedOffCode, signedOffMessage } from '../../../shared/results/signed-off';
import type { ImportedEntry } from '../../../shared/import/registrations';
import styles from './save-import.module.css';
import { StatusIcon } from '../../status-icon';

type ImportEvent = { event_id: string; event_name: string; event_date: string };
type ImportCounts = { added: number; updated: number; unchanged: number };

export function SaveImport({ client, session, entries, onSaving }: {
  client: SupabaseClient;
  session: Session;
  entries: readonly ImportedEntry[];
  onSaving: (saving: boolean) => void;
}) {
  const token = session.access_token;
  const [events, setEvents] = useState<ImportEvent[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [eventId, setEventId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<ImportCounts | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const writing = useRef(false);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      const { data, error } = await client.rpc('list_my_import_events')
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(request.signal);
      if (request.signal.aborted) return;
      setListFailed(Boolean(error));
      setEvents(data ?? null);
      const requested = new URLSearchParams(window.location.search).get('event');
      if (requested && data?.some((event: ImportEvent) => event.event_id === requested)) {
        setEventId((selected) => selected || requested);
      }
    })();
    return () => request.abort();
  }, [client, token, attempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!events?.some(({ event_id }) => event_id === eventId) || writing.current) return;
    writing.current = true;
    setSaving(true);
    onSaving(true);
    setFailure(null);
    try {
      const { data, error } = await client
        .rpc('import_event_entries', { target_event: eventId, rows: entries })
        .setHeader('Authorization', `Bearer ${token}`);
      if (error) {
        setFailure(error.code === '42501'
          ? 'You need to be an organizer of the selected event.'
          : error.code === signedOffCode ? signedOffMessage
          : error.code === '22023' || error.code === '23505' || error.code === '55P03'
            ? error.message
            : 'We couldn’t confirm the import. Check your connection and try again.');
      } else {
        setSaved(data as ImportCounts);
      }
    } finally {
      writing.current = false;
      setSaving(false);
      onSaving(false);
    }
  }

  if (listFailed) {
    return (
      <div className="stack">
        <p className="error" role="alert"><strong>Error:</strong> Couldn’t load your events.</p>
        <button className="secondary" type="button" onClick={() => {
          setListFailed(false);
          setAttempt((current) => current + 1);
        }}>Retry loading events</button>
      </div>
    );
  }
  if (!events) return <p role="status">Loading your events…</p>;
  if (!events.length) return <p>You need an organizer assignment to save riders to an event.</p>;

  return (
    <form className="stack" aria-label="Save registration import" onSubmit={(event) => void save(event)}>
      <label htmlFor="import-event">Event</label>
      <select className={styles.event} id="import-event" value={eventId} disabled={saving} onChange={(event) => {
        setEventId(event.target.value);
        setSaved(null);
        setFailure(null);
      }}>
        <option value="">Choose an event</option>
        {events.map((event) => (
          <option key={event.event_id} value={event.event_id}>{event.event_name} · {event.event_date}</option>
        ))}
      </select>
      <button type="submit" disabled={!eventId || saving || Boolean(saved)}>{saving ? 'Saving riders…' : 'Save riders'}</button>
      {failure && <p className="error" role="alert"><strong>Error:</strong> {failure}</p>}
      {saved && (
        <p className="status" role="status" data-tone="done">
          <StatusIcon done />Saved. {saved.added} added, {saved.updated} updated, {saved.unchanged} unchanged.
        </p>
      )}
    </form>
  );
}
