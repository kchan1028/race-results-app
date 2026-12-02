const databaseName = 'race-results-timing-outbox';
const storeName = 'writes';
const clientIndex = 'by-client-id';

export type TimingWrite = {
  clientId: string;
  raceId: string;
  kind: 'crossing' | 'device_wave_event';
  payload: Record<string, unknown>;
};

export type PendingTimingWrite = TimingWrite & { sequence: number };

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      reject(transaction.error ?? new DOMException('Outbox write aborted', 'AbortError'));
    };
  });
}

export async function openTimingOutbox() {
  const request = indexedDB.open(databaseName, 1);
  request.onupgradeneeded = () => {
    const store = request.result.createObjectStore(storeName, {
      keyPath: 'sequence',
      autoIncrement: true,
    });
    store.createIndex(clientIndex, 'clientId', { unique: true });
  };

  const database = await requestResult(request);
  database.onversionchange = () => database.close();

  return {
    async append(write: TimingWrite): Promise<void> {
      if (!write.clientId.trim() || !write.raceId.trim()) {
        throw new TypeError('An outbox write needs a client ID and a race ID');
      }
      const transaction = database.transaction(storeName, 'readwrite', { durability: 'strict' });
      const store = transaction.objectStore(storeName);
      const insert = store.add({
        clientId: write.clientId,
        raceId: write.raceId,
        kind: write.kind,
        payload: write.payload,
      });
      insert.onerror = (event) => {
        // A retry keeps the first durable payload and its order in the queue.
        if (insert.error?.name === 'ConstraintError') event.preventDefault();
      };
      await committed(transaction);
    },

    async pending(): Promise<PendingTimingWrite[]> {
      const store = database.transaction(storeName).objectStore(storeName);
      return requestResult(store.getAll());
    },

    async removeAcknowledged(clientId: string): Promise<void> {
      const transaction = database.transaction(storeName, 'readwrite', { durability: 'strict' });
      const store = transaction.objectStore(storeName);
      const keyRequest = store.index(clientIndex).getKey(clientId);
      keyRequest.onsuccess = () => {
        if (keyRequest.result !== undefined) store.delete(keyRequest.result);
      };
      await committed(transaction);
    },

    close(): void {
      database.close();
    },
  };
}
