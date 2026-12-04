import type { TimingWrite } from './index';
import { createTimingSync, type TimingSyncResult } from './sync';

type TimingSession = { user: { id: string } } | null;

type TimingAuth = {
  onAuthStateChange(callback: (event: string, session: TimingSession) => void): {
    data: { subscription: { unsubscribe(): void } };
  };
};

type TimingConnection = {
  readonly navigator: { readonly onLine: boolean };
  addEventListener(type: 'online', listener: () => void): void;
  removeEventListener(type: 'online', listener: () => void): void;
};

export type SignedInSyncStatus =
  | TimingSyncResult
  | { status: 'signed-out' }
  | { status: 'offline' }
  | { status: 'stopped' }
  | { status: 'account-changed' }
  | { status: 'failed'; error: unknown };

// Sends queued timing writes only while a timer is signed in and the device is online. The
// database refuses writes without a session, so sending them would only block the queue.
// The account a queued write belongs to. The database accepts it only from that account.
function writerOf({ kind, payload }: TimingWrite): unknown {
  return kind === 'crossing' ? payload.operatorId : payload.enteredBy;
}

export function startSignedInTimingSync<Write extends TimingWrite>({
  auth,
  outbox,
  send,
  connection = window,
  onStatus = () => {},
}: {
  auth: TimingAuth;
  outbox: Parameters<typeof createTimingSync<Write>>[0];
  send: (write: Write) => Promise<void>;
  connection?: TimingConnection;
  onStatus?: (status: SignedInSyncStatus) => void;
}) {
  let stopped = false;
  let account: string | null = null;
  // Changes on every sign-in, sign-out and account switch, but not on a token refresh. A flush
  // belongs to one generation and stops when it ends.
  let generation = 0;
  let flushAccount: string | null = null;
  let flushGeneration = 0;
  const paused = new Error('Timing sync paused');

  // Each flush sends only the signed-in account's writes. Another timer's writes on this device
  // wait in the queue until that timer signs in again, so none are refused or misattributed.
  const accountOutbox = {
    pending: async () => (await outbox.pending()).filter((write) => writerOf(write) === flushAccount),
    removeAcknowledged: (clientId: string) => outbox.removeAcknowledged(clientId),
  };

  // Every send rechecks the account and the connection, so a flush stops before its next write
  // when the timer signs out, another account signs in, or the device goes offline.
  const sync = createTimingSync(accountOutbox, (write: Write) => {
    if (stopped || flushGeneration !== generation || !connection.navigator.onLine) return Promise.reject(paused);
    return send(write);
  });

  async function attempt(requestedIn: number): Promise<SignedInSyncStatus> {
    if (stopped) return { status: 'stopped' };
    // A flush asked for by one account never sends another's writes. The new account's own flush
    // reports its result.
    if (requestedIn !== generation) return account === null ? { status: 'signed-out' } : { status: 'account-changed' };
    let status: SignedInSyncStatus;
    if (account === null) {
      status = { status: 'signed-out' };
    } else if (!connection.navigator.onLine) {
      status = { status: 'offline' };
    } else {
      flushAccount = account;
      flushGeneration = generation;
      try {
        status = await sync.flush();
      } catch (error) {
        status = { status: 'failed', error };
      }
      // Report what changed during the flush, even when no later send ran the pause check.
      if (stopped) return { status: 'stopped' };
      if (flushGeneration !== generation) {
        // A later flush for the new account reports its own result.
        return account === null ? { status: 'signed-out' } : { status: 'account-changed' };
      }
      if (status.status === 'blocked' && status.error === paused) status = { status: 'offline' };
    }
    if (!stopped) onStatus(status);
    return status;
  }

  // Flushes run one after another, so each reads the queue after the previous one settles. A
  // rejected attempt (for example a throwing onStatus) still lets later flushes run.
  let previous: Promise<unknown> = Promise.resolve();
  function flush(): Promise<SignedInSyncStatus> {
    const requestedIn = generation;
    const run = previous.then(() => attempt(requestedIn), () => attempt(requestedIn));
    previous = run.catch(() => {});
    return run;
  }

  const sendQueued = () => { void flush(); };
  const { data } = auth.onAuthStateChange((_event, session) => {
    const next = session?.user.id ?? null;
    if (next !== account || next === null) generation += 1;
    account = next;
    sendQueued();
  });
  connection.addEventListener('online', sendQueued);

  return {
    flush,
    stop(): void {
      stopped = true;
      data.subscription.unsubscribe();
      connection.removeEventListener('online', sendQueued);
    },
  };
}
