'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js';
import { browserSupabase, codeVerifierSupabase } from '../../client/supabase';
import { signOutStaff, verifyStaffCode } from '../../client/staff-session';
import { useStaffTools } from '../staff-tools';
import styles from './sign-in.module.css';

type Step = { name: 'loading' } | { name: 'email' } | { name: 'code'; email: string } | { name: 'signed-in'; email: string };

const sendFailed = 'We couldn’t send a code to that email. Check the address, or ask the race organizer to add you as staff.';
const codeFailed = 'That code didn’t work. It may have expired. Check the latest email, or send a new code.';
const unreachable = 'We couldn’t reach the sign-in service. Check your connection and try again.';
const tooMany = 'Too many attempts. Wait a minute, then try again.';

// Connection problems and rate limits get their own message, so an enrolled timer isn't sent to
// the organizer or told the code is wrong.
function failureText(error: AuthError | null, otherwise: string): string {
  if (error && isAuthRetryableFetchError(error)) return unreachable;
  if (error?.status === 429) return tooMany;
  return otherwise;
}

export function SignInForm() {
  const supabase = browserSupabase();
  const access = useStaffTools();
  const [step, setStep] = useState<Step>({ name: 'loading' });
  const [pending, setPending] = useState(false);
  // Sign-out has its own busy state, so a stalled code request never blocks it.
  const [signingOut, setSigningOut] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  // Set straight from auth events, so a request that finishes after another tab signs in can
  // tell and stay quiet.
  const signedIn = useRef(false);

  // Follow the auth client, so a sign-out in another tab or an expired session shows here too.
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const email = session?.user.email;
      signedIn.current = Boolean(email);
      if (email) setMessage(null);
      setStep((current) => {
        if (email) return { name: 'signed-in', email };
        return current.name === 'code' || current.name === 'email' ? current : { name: 'email' };
      });
    });
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (step.name === 'code') codeInput.current?.focus();
  }, [step.name]);

  if (!supabase) {
    return <p role="alert">Sign-in isn’t set up on this server yet. Ask the race organizer.</p>;
  }
  if (step.name === 'loading') return <p>Checking whether you’re signed in…</p>;

  async function run(action: () => Promise<void>) {
    setPending(true);
    setMessage(null);
    try {
      await action();
    } finally {
      setPending(false);
    }
  }

  // Refusing unknown emails reveals which addresses are staff. The project owner accepted this
  // for the club trial (SECURITY.md); Supabase Auth returns the refusal, so the page cannot hide it.
  async function sendCode(email: string) {
    const { error } = await supabase!.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (signedIn.current) return;
    if (error) {
      setMessage({ kind: 'error', text: failureText(error, sendFailed) });
      return;
    }
    setStep({ name: 'code', email });
    setMessage({ kind: 'info', text: `We sent a 6-digit code to ${email}.` });
  }

  function onEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    void run(() => sendCode(email));
  }

  function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step.name !== 'code') return;
    const token = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    const { email } = step;
    void run(async () => {
      const result = await verifyStaffCode(supabase!, codeVerifierSupabase()!, email, token);
      // A sign-out after the check began wins, and its own tab reports it.
      if ('superseded' in result) return;
      if ('error' in result) {
        if (signedIn.current) return;
        setMessage({ kind: 'error', text: failureText(result.error, codeFailed) });
        return;
      }
      setStep({ name: 'signed-in', email: result.session.user.email ?? email });
    });
  }

  function signOut() {
    setSigningOut(true);
    setMessage(null);
    void (async () => {
      if (!(await signOutStaff(supabase!))) {
        setMessage({ kind: 'error', text: 'Sign-out didn’t finish, so you’re still signed in. Check the connection and try again.' });
        return;
      }
      setStep({ name: 'email' });
      setMessage({ kind: 'info', text: 'You’re signed out.' });
    })().finally(() => setSigningOut(false));
  }

  return (
    <div className="stack" aria-busy={pending || signingOut}>
      {step.name === 'email' && (
        <form className="stack" onSubmit={onEmail}>
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" inputMode="email" required />
          <button type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send code'}</button>
        </form>
      )}

      {step.name === 'code' && (
        <form className="stack" onSubmit={onCode}>
          <label htmlFor="code">6-digit code</label>
          <input
            ref={codeInput} id="code" name="code" className="numeric" inputMode="numeric"
            autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
            aria-describedby="code-hint"
          />
          <p id="code-hint" className="hint">Sent to {step.email}. Codes expire after a short time.</p>
          <button type="submit" disabled={pending}>{pending ? 'Checking…' : 'Sign in'}</button>
          <div className="row">
            <button type="button" className="secondary" disabled={pending} onClick={() => void run(() => sendCode(step.email))}>
              Send a new code
            </button>
            <button type="button" className="secondary" disabled={pending} onClick={() => { setMessage(null); setStep({ name: 'email' }); }}>
              Use a different email
            </button>
          </div>
        </form>
      )}

      {step.name === 'signed-in' && (
        <div className="stack">
          <p className="status">Signed in as <strong>{step.email}</strong></p>
          <h2>Race-day tools</h2>
          {access.state === 'loading' && <p>Loading your staff tools…</p>}
          {access.state === 'failed' && (
            <div>
              <p>Couldn’t load your staff tools. Check your connection.</p>
              <button type="button" className="secondary" onClick={access.retry}>Retry loading tools</button>
            </div>
          )}
          {access.state === 'ready' && (access.tools.length ? (
            <nav aria-label="Staff tools" className={`${styles.tools} link-rows`}>
              {access.tools.includes('start') && <Link href="/start">Start a wave</Link>}
              {access.tools.includes('time') && <Link href="/time">Time a wave</Link>}
              {access.tools.includes('time') && <Link href="/time/pair">Show this phone’s id</Link>}
              {access.tools.includes('review') && <Link href="/review">Review a wave</Link>}
              {access.tools.includes('review') && <Link href="/review/handoff">Approve a replacement phone</Link>}
              {access.tools.includes('events') && <Link href="/admin/events/new">Create an event</Link>}
              {access.tools.includes('import') && <Link href="/admin/import">Import riders</Link>}
            </nav>
          ) : <p>You have no staff assignments. Ask the event organizer to assign you a role.</p>)}
          <button type="button" className="secondary" disabled={signingOut} onClick={signOut}>Sign out</button>
        </div>
      )}

      <p className={message?.kind === 'error' ? 'error' : 'hint'} role="status" aria-live="polite">
        {message && (message.kind === 'error' ? <><strong>Error:</strong> {message.text}</> : message.text)}
      </p>
    </div>
  );
}
