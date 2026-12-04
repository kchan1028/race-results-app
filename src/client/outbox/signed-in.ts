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
  | { status: 'failed'; error: unknown };

// Sends queued timing writes only while a timer is signed in and the device is online. The
// database refuses writes without a session, so sending them would only block the queue.
export function startSignedInTimingSync<Write extends { clientId: string }>({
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
  let signedIn = false;
  let stopped = false;
  // Changes on every auth event, so a send that outlives its session cannot report over newer state.
  let sessionChanges = 0;
  let sync = syncForSession();

  // Each session gets its own sync, and every send checks the session is unchanged, so a flush
  // begun by one account stops before sending anything once that account signs out or changes.
  function syncForSession() {
    const session = sessionChanges;
    return createTimingSync(outbox, (write: Write) => {
      if (stopped || session !== sessionChanges) {
        return Promise.reject(new Error('The timing session changed during sync'));
      }
      return send(write);
    });
  }

  async function flush(): Promise<SignedInSyncStatus> {
    if (stopped) return { status: 'stopped' };
    const startedUnder = sessionChanges;
    let status: SignedInSyncStatus;
    if (!signedIn) {
      status = { status: 'signed-out' };
    } else if (!connection.navigator.onLine) {
      status = { status: 'offline' };
    } else {
      try {
        status = await sync.flush();
      } catch (error) {
        status = { status: 'failed', error };
      }
    }
    if (!stopped && startedUnder === sessionChanges) onStatus(status);
    return status;
  }

  const sendQueued = () => { void flush(); };
  const { data } = auth.onAuthStateChange((_event, session) => {
    signedIn = session !== null;
    sessionChanges += 1;
    sync = syncForSession();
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
