const databaseName = 'race-results-timing-outbox';
const storeName = 'writes';
const captureStoreName = 'captures';
const clientIndex = 'by-client-id';
const captureSequenceIndex = 'by-wave-device-sequence';

export type TimingWrite = {
  clientId: string;
  raceId: string;
  kind: 'crossing' | 'device_wave_event';
  payload: Record<string, unknown>;
};

export type PendingTimingWrite = TimingWrite & { sequence: number };

type TimingCapture = TimingWrite & {
  kind: 'crossing';
  payload: { deviceId: string; source: 'manual'; version: 1 };
};

function requireWriteIds(write: TimingWrite): void {
  if (!write.clientId.trim() || !write.raceId.trim()) {
    throw new TypeError('An outbox write needs a client ID and a race ID');
  }
}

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
  const request = indexedDB.open(databaseName, 2);
  request.onupgradeneeded = ({ oldVersion }) => {
    if (oldVersion === 0) {
      const store = request.result.createObjectStore(storeName, {
        keyPath: 'sequence',
        autoIncrement: true,
      });
      store.createIndex(clientIndex, 'clientId', { unique: true });
    }
    const captures = request.result.createObjectStore(captureStoreName, { keyPath: 'clientId' });
    captures.createIndex(captureSequenceIndex, ['raceId', 'deviceId', 'sequence'], { unique: true });
  };

  const database = await requestResult(request);
  database.onversionchange = () => database.close();

  return {
    async append(write: TimingWrite): Promise<void> {
      requireWriteIds(write);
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

    async appendCapture(write: TimingCapture): Promise<void> {
      requireWriteIds(write);
      if (!write.payload.deviceId.trim() || write.payload.source !== 'manual' || write.payload.version !== 1) {
        throw new TypeError('A timing capture needs a device ID and must be an original manual crossing');
      }
      const { clientId, raceId, kind, payload } = structuredClone(write);
      const { deviceId } = payload;
      const transaction = database.transaction([storeName, captureStoreName], 'readwrite', { durability: 'strict' });
      const queue = transaction.objectStore(storeName);
      const captures = transaction.objectStore(captureStoreName);
      const saved = captures.getKey(clientId);
      const queued = queue.index(clientIndex).getKey(clientId);
      queued.onsuccess = () => {
        // Requests run in order. Check saved captures as well as older queued writes.
        if (saved.result !== undefined || queued.result !== undefined) return;
        const scope = IDBKeyRange.bound([raceId, deviceId, 0], [raceId, deviceId, Number.MAX_SAFE_INTEGER]);
        const latest = captures.index(captureSequenceIndex).openCursor(scope, 'prev');
        latest.onsuccess = () => {
          const sequence = (latest.result?.value.sequence ?? 0) + 1;
          if (!Number.isSafeInteger(sequence)) {
            transaction.abort();
            return;
          }
          captures.add({ clientId, raceId, deviceId, sequence });
          queue.add({ clientId, raceId, kind, payload: { ...payload, deviceSeq: sequence } });
        };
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
