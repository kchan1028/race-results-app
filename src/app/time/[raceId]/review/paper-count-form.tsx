'use client';

import { useRef, useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import styles from './wave-review.module.css';

export function PaperCountForm({ raceId, devices, onSaved }: {
  raceId: string;
  devices: readonly { device_id: string }[];
  onSaved: () => void;
}) {
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<{ device: string; count: number; id: string }>();
  const saving = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const client = browserSupabase();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const device = String(form.get('device') ?? '');
    const count = String(form.get('count') ?? '');
    const input = retry ?? { device, count: Number(count), id: crypto.randomUUID() };
    if (!retry && (!devices.some(({ device_id }) => device_id === device) || !/^\d+$/.test(count) || input.count > 2_147_483_647)) {
      setStatus('Choose a phone and enter its whole-number crossing count.');
      return;
    }
    saving.current = true;
    setPending(true);
    setRetry(input);
    setStatus('');
    try {
      const { error, status: httpStatus } = await client.rpc('record_paper_finish_count', {
        wave_id: raceId, timing_device_id: input.device, reported_count: input.count, write_id: input.id,
      }).abortSignal(AbortSignal.timeout(15_000));
      if (error && !(httpStatus >= 400 && httpStatus < 500)) throw error;
      setRetry(undefined);
      if (error) {
        setStatus('Couldn’t save the paper count. Check the phone, count, and your event assignment.');
      } else {
        setStatus(`Paper count saved for phone ${input.device.slice(0, 8)}.`);
        onSaved();
      }
    } catch {
      setStatus('Couldn’t confirm the save. Retry the same paper count.');
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <details>
      <summary className={styles.reviewSummary}>Record a paper finish count</summary>
      <form className={styles.placement} aria-label="Record a paper finish count" onSubmit={save}>
        <p>Copy the total crossings recorded on the phone at the end of the wave.</p>
        <label htmlFor="paper-count-device">Timing phone</label>
        <select id="paper-count-device" name="device" required disabled={!!retry}>
          <option value="">Choose a phone</option>
          {devices.map(({ device_id }) => <option key={device_id} value={device_id}>{device_id.slice(0, 8)}</option>)}
        </select>
        <label htmlFor="paper-crossings">Recorded crossings</label>
        <input id="paper-crossings" name="count" type="number" min="0" max="2147483647" step="1" required disabled={!!retry} />
        <button type="submit" disabled={pending}>{pending ? 'Saving…' : retry ? 'Retry paper count' : 'Save paper count'}</button>
        <p role="status">{status}</p>
      </form>
    </details>
  );
}
