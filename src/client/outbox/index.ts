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

type DeviceFinishReport = Pick<TimingWrite, 'clientId' | 'raceId'> & {
  deviceId: string;
  enteredBy: string;
  capturedAtMs: number;
};

function requireWriteIds(write: Pick<TimingWrite, 'clientId' | 'raceId'>): void {
  if (!write.clientId.trim() || !write.raceId.trim()) {
    throw new TypeError('An outbox write needs a client ID and a race ID');
  }
}

function captureRange(raceId: string, deviceId: string): IDBKeyRange {
  return IDBKeyRange.bound([raceId, deviceId, 0], [raceId, deviceId, Number.MAX_SAFE_INTEGER]);
}

function enqueueFirstWrite(store: IDBObjectStore, { clientId, raceId, kind, payload }: TimingWrite): void {
  const insert = store.add({ clientId, raceId, kind, payload });
  insert.onerror = (event) => {
    // A retry keeps the first durable payload and its order in the queue.
    if (insert.error?.name === 'ConstraintError') event.preventDefault();
  };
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
      enqueueFirstWrite(transaction.objectStore(storeName), write);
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
        const scope = captureRange(raceId, deviceId);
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

    async appendDeviceFinishReport(report: DeviceFinishReport): Promise<void> {
      requireWriteIds(report);
      const { clientId, raceId, deviceId, capturedAtMs, enteredBy } = report;
      if (!deviceId.trim() || !enteredBy.trim() || !Number.isSafeInteger(capturedAtMs) || capturedAtMs < 0) {
        throw new TypeError('A device finish report needs a device ID, an operator ID and an epoch time in milliseconds');
      }

      // Share the capture transaction's stores so the count and queue order agree.
      const transaction = database.transaction([storeName, captureStoreName], 'readwrite', { durability: 'strict' });
      const queue = transaction.objectStore(storeName);
      const captures = transaction.objectStore(captureStoreName).index(captureSequenceIndex);
      const scope = captureRange(raceId, deviceId);
      const count = captures.count(scope);
      const latest = captures.openCursor(scope, 'prev');
      latest.onsuccess = () => {
        enqueueFirstWrite(queue, {
          clientId,
          raceId,
          kind: 'device_wave_event',
          payload: {
            deviceId, enteredBy, capturedAtMs, source: 'device', kind: 'end',
            crossingCount: count.result,
            lastSeq: latest.result?.value.sequence ?? 0,
          },
        });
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
