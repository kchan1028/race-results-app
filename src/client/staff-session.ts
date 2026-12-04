import type { AuthError, Session, SupabaseClient } from '@supabase/supabase-js';

// Sign-in and sign-out on a shared timing phone. Any sign-out, in any tab, wins over a code check
// that was still running (project owner decision, 2026-12-04).
const signOutsKey = 'race-results-sign-outs';
const lockName = 'race-results-sign-in';

// A device-wide count of sign-outs. Read synchronously, so it never depends on when another
// tab's auth event arrives.
function signOutCount(): number {
  try {
    return Number(localStorage.getItem(signOutsKey) ?? 0);
  } catch {
    return 0;
  }
}

// Sign-in saves and sign-outs take turns across tabs. A sign-out steals the lock, so a stalled
// request can never block it.
function withLock<T>(task: () => Promise<T>, steal = false): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return task();
  return navigator.locks.request(lockName, steal ? { steal: true } : {}, task) as Promise<T>;
}

export type CodeCheck = { session: Session } | { error: AuthError | null } | { superseded: true };

// Checks the code with a client that saves nothing, then saves the session on the main client
// only if no sign-out happened since the check began.
export async function verifyStaffCode(
  main: SupabaseClient,
  verifier: SupabaseClient,
  email: string,
  token: string,
): Promise<CodeCheck> {
  const signOutsBefore = signOutCount();
  const { data, error } = await verifier.auth.verifyOtp({ email, token, type: 'email' });
  if (error || !data.session) return { error };
  const verified = data.session;
  try {
    return await withLock(async (): Promise<CodeCheck> => {
      if (signOutCount() !== signOutsBefore) return { superseded: true };
      const { data: saved, error: saveError } = await main.auth.setSession(verified);
      // A sign-out can steal the lock while setSession waits on its user lookup; setSession can't
      // be cancelled, so the stale session may be saved briefly. Undo it if it is still the stored
      // session, so a newer timer's session is never cleared. Residual: if the lookup hangs across
      // a sign-out and a whole new sign-in, the late save replaces that newer session and the undo
      // leaves the device signed out (safe; that timer signs in again). Closing it would mean
      // replacing supabase-js storage and its cross-tab broadcast.
      if (signOutCount() !== signOutsBefore) {
        const { data: stored } = await main.auth.getSession();
        if (stored.session?.access_token === verified.access_token) await main.auth.signOut({ scope: 'local' });
        return { superseded: true };
      }
      return saveError || !saved.session ? { error: saveError } : { session: saved.session };
    });
  } catch {
    // The lock was stolen by a sign-out; the task above still undoes any late save.
    return { superseded: true };
  }
}

// Returns whether this device is now signed out.
export function signOutStaff(main: SupabaseClient): Promise<boolean> {
  return withLock(async () => {
    try {
      localStorage.setItem(signOutsKey, String(signOutCount() + 1));
    } catch {
      // Storage blocked: the sign-out below still clears the session.
    }
    // A local sign-out clears this device even when the server can't be reached: supabase-js
    // 2.119.2 removes the stored session before it sends the logout request. Trust what is still
    // stored, not the response.
    await main.auth.signOut({ scope: 'local' });
    const { data } = await main.auth.getSession();
    return data.session === null;
  }, true);
}
