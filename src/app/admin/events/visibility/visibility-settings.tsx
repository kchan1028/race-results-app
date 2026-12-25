'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { browserSupabase } from '../../../../client/supabase';
import { signedOffCode, signedOffMessage } from '../../../../shared/results/signed-off';
import { glossary } from '../../../../content/help';
import { HelpTerm } from '../../../help/help-term';
import { HelpFrame } from '../../../help/page-help';
import { ConfirmAction } from '../../../confirm-action';
import styles from './visibility-settings.module.css';

type Wave = { id: string; name: string; published_snapshot_seq: number | null; latest_snapshot_seq: number | null };
type Event = { event_id: string; event_name: string; event_date: string; public_visibility: boolean; published: boolean; waves: Wave[] };

export function VisibilitySettings({ preferredEvent }: { preferredEvent?: string }) {
  const client = browserSupabase();
  const [session, setSession] = useState<Session | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, next) => setSession(next)).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <HelpFrame page="visibility">
      <main>
        <h1>Event visibility</h1>
        <p><Link href="/admin/events/series">Set up a series</Link></p>
        {!client ? <p>Event settings aren’t configured.</p>
          : session === undefined ? <p role="status">Checking staff sign-in…</p>
          : !session ? <p><Link href="/sign-in">Sign in to manage event visibility</Link></p>
          : <ManageEvents key={session.user.id} client={client} token={session.access_token} preferredEvent={preferredEvent} />}
      </main>
    </HelpFrame>
  );
}

function ManageEvents({ client, token, preferredEvent }: { client: SupabaseClient; token: string; preferredEvent?: string }) {
  const [events, setEvents] = useState<Event[] | null>();
  const [selected, setSelected] = useState(preferredEvent ?? '');

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      const { data, error } = await client.rpc('list_my_event_publication')
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(request.signal);
      if (!request.signal.aborted) setEvents(error ? null : data);
    })();
    return () => request.abort();
  }, [client, token]);

  if (events === undefined) return <p role="status">Loading your events…</p>;
  if (!events) return <p role="alert">Couldn’t load your events. Reload to try again.</p>;
  if (!events.length) return <p>You need event owner or club admin access to manage visibility.</p>;
  const event = events.find(({ event_id }) => event_id === selected) ?? events[0];

  function update(updated: Event) {
    setEvents((list) => list?.map((item) => item.event_id === updated.event_id ? updated : item));
  }

  return <>
    <div className="stack">
      <label htmlFor="your-event">Event</label>
      <select id="your-event" value={event.event_id} onChange={(change) => setSelected(change.target.value)}>
        {events.map((item) => <option key={item.event_id} value={item.event_id}>{item.event_name} · {item.event_date}</option>)}
      </select>
    </div>
    <EventPublication key={event.event_id} event={event} client={client} token={token} update={update} />
  </>;
}

function EventPublication({ event, client, token, update }: { event: Event; client: SupabaseClient; token: string; update: (event: Event) => void }) {
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [releasing, setReleasing] = useState<Wave | null>(null);

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (pending) return;
    const form = new FormData(formEvent.currentTarget);
    const showPublicly = form.get('visibility') === 'public';
    const publishPage = form.has('published');
    setPending(true);
    setMessage('');
    try {
      const { error } = await client.rpc('set_event_publication', {
        target_event: event.event_id, show_publicly: showPublicly, publish_page: publishPage,
      }).setHeader('Authorization', `Bearer ${token}`);
      if (error) throw error;
      update({ ...event, public_visibility: showPublicly, published: publishPage });
      setMessage('Visibility saved.');
    } catch {
      setMessage('Couldn’t save visibility. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  async function release(wave: Wave, snapshot: number | null) {
    if (pending) return;
    setPending(true);
    setMessage('');
    try {
      const { error } = await client.rpc('set_wave_publication', {
        target_wave: wave.id, release_snapshot: snapshot,
      }).setHeader('Authorization', `Bearer ${token}`);
      if (error?.code === signedOffCode) return setMessage(signedOffMessage);
      if (error) throw error;
      update({ ...event, waves: event.waves.map((item) => item.id === wave.id ? { ...item, published_snapshot_seq: snapshot } : item) });
      setMessage(snapshot === null ? 'Results withdrawn.' : 'Provisional results released.');
    } catch {
      setMessage('Couldn’t save the results setting. Try again.');
    } finally {
      setPending(false);
    }
  }

  return <>
    <section>
      <form className={`stack ${styles.panel}`} onSubmit={save}>
        <fieldset>
          <legend>Who can see this event?</legend>
          <label className={styles.choice}>
            <input type="radio" name="visibility" value="public" aria-labelledby="visibility-public"
              aria-describedby="visibility-public-note" defaultChecked={event.public_visibility} disabled={pending} />
            <span><strong id="visibility-public">Public</strong><small id="visibility-public-note">Anyone can find the published event and see available results.</small></span>
          </label>
          <label className={styles.choice}>
            <input type="radio" name="visibility" value="private" aria-labelledby="visibility-private"
              aria-describedby="visibility-private-note" defaultChecked={!event.public_visibility} disabled={pending} />
            <span><strong id="visibility-private">Private</strong><small id="visibility-private-note">Only authorized staff can access the event and its results.</small></span>
          </label>
        </fieldset>
        <label className={styles.choice}><input type="checkbox" name="published" defaultChecked={event.published} disabled={pending} /> Publish event page</label>
        <p className="hint">Drafts and private events stay out of search. Visibility applies to every <HelpTerm entry={glossary.wave}>wave</HelpTerm> and result.</p>
        <button disabled={pending}>Save visibility</button>
      </form>
      <p>{event.public_visibility && event.published ? 'Public event page is visible.' : 'Public event page is hidden.'}
        {event.public_visibility && event.published && <> <a href={`/e/${event.event_id}`}>View public page</a></>}
      </p>
    </section>
    <section>
      <h2>Race results</h2>
      <p>Release a frozen result as Provisional. A newer freeze stays private until you release it.</p>
      <ul>
        {event.waves.map((wave) => <li key={wave.id}>
          <strong>{wave.name}</strong>
          <div className="row">
            {wave.latest_snapshot_seq !== null && wave.published_snapshot_seq !== wave.latest_snapshot_seq &&
              <button type="button" className="secondary" disabled={pending}
                onClick={() => setReleasing(wave)}>Release snapshot {wave.latest_snapshot_seq}</button>}
            {wave.published_snapshot_seq !== null &&
              <button type="button" className="secondary" disabled={pending}
                onClick={() => void release(wave, null)}>Withdraw results</button>}
          </div>
          <p className="hint">{wave.published_snapshot_seq !== null ? `Released snapshot ${wave.published_snapshot_seq}`
            : wave.latest_snapshot_seq !== null ? 'Results have not been released.' : 'No frozen results yet.'}</p>
        </li>)}
      </ul>
      {releasing?.latest_snapshot_seq != null && (
        <ConfirmAction
          title="Release this result?"
          body={`This releases snapshot ${releasing.latest_snapshot_seq}. Riders can see it on the public page. Withdraw results takes it off the public page.`}
          confirmLabel="Release this result"
          onConfirm={() => {
            const wave = releasing;
            const snapshot = wave.latest_snapshot_seq;
            setReleasing(null);
            if (snapshot != null) void release(wave, snapshot);
          }}
          onDismiss={() => setReleasing(null)}
        />
      )}
    </section>
    <p role="status">{message}</p>
  </>;
}
