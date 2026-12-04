import type { TimingSyncResult } from './sync';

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
  | { status: 'failed'; error: unknown };

// Sends queued timing writes only while a timer is signed in and the device is online. The
// database refuses writes without a session, so sending them would only block the queue.
export function startSignedInTimingSync({
  auth,
  sync,
  connection = window,
  onStatus = () => {},
}: {
  auth: TimingAuth;
  sync: { flush(): Promise<TimingSyncResult> };
  connection?: TimingConnection;
  onStatus?: (status: SignedInSyncStatus) => void;
}) {
  let signedIn = false;

  async function flush(): Promise<SignedInSyncStatus> {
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
    onStatus(status);
    return status;
  }

  const sendQueued = () => { void flush(); };
  const { data } = auth.onAuthStateChange((_event, session) => {
    signedIn = session !== null;
    sendQueued();
  });
  connection.addEventListener('online', sendQueued);

  return {
    flush,
    stop(): void {
      data.subscription.unsubscribe();
      connection.removeEventListener('online', sendQueued);
    },
  };
}
