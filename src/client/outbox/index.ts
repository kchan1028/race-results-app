const databaseName = 'race-results-timing-outbox';
const storeName = 'writes';
const captureStoreName = 'captures';
const finishStoreName = 'device-finishes';
const clientIndex = 'by-client-id';
const captureSequenceIndex = 'by-wave-device-sequence';
export const undoWindowMs = 10_000;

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

type CaptureScope = { raceId: string; deviceId: string; operatorId: string };
type UnknownCapture = {
  crossingId: string;
  operatorId: string;
  crossedAtMs: number;
  clockOffsetMs: number;
};
type MeasuredCapture = UnknownCapture & { bib: number | null; capturedAtMs: number };

type CaptureRecord = {
  clientId: string;
  raceId: string;
  deviceId: string;
  sequence: number;
  unknown?: UnknownCapture;
  measured?: MeasuredCapture;
  resolutionId?: string;
  undone?: boolean;
  refused?: boolean;
};

function measuredCapture(payload: TimingWrite['payload']): MeasuredCapture | undefined {
  const { bib, crossingId, operatorId, crossedAtMs, clockOffsetMs, capturedAtMs } = payload;
  if ((bib === null || typeof bib === 'number') && typeof crossingId === 'string'
    && typeof operatorId === 'string' && typeof crossedAtMs === 'number'
    && typeof clockOffsetMs === 'number' && typeof capturedAtMs === 'number') {
    return { bib, crossingId, operatorId, crossedAtMs, clockOffsetMs, capturedAtMs };
  }
}

function unknownCapture(payload: TimingWrite['payload']): UnknownCapture | undefined {
  const { bib, crossingId, operatorId, crossedAtMs, clockOffsetMs } = payload;
  if (bib === null && typeof crossingId === 'string' && typeof operatorId === 'string'
    && typeof crossedAtMs === 'number' && typeof clockOffsetMs === 'number') {
    return { crossingId, operatorId, crossedAtMs, clockOffsetMs };
  }
}

type DeviceReport = Pick<TimingWrite, 'clientId' | 'raceId'> & {
  deviceId: string;
  enteredBy: string;
  capturedAtMs: number;
};

type DeviceFinish = {
  raceId: string;
  deviceId: string;
  clientId: string;
  crossingCount: number;
};

function requireDeviceReport(report: DeviceReport, kind: 'finish' | 'resume' = 'finish'): void {
  requireWriteIds(report);
  if (!report.deviceId.trim() || !report.enteredBy.trim()
    || !Number.isSafeInteger(report.capturedAtMs) || report.capturedAtMs < 0) {
    throw new TypeError(`A device ${kind} report needs a device ID, an operator ID and an epoch time in milliseconds`);
  }
}

function queueResume(queue: IDBObjectStore, finishes: IDBObjectStore, report: DeviceReport): void {
  const { raceId, deviceId, clientId, capturedAtMs, enteredBy } = report;
  queue.add({
    clientId, raceId, kind: 'device_wave_event',
    payload: { deviceId, enteredBy, capturedAtMs, source: 'device', kind: 'resume' },
  });
  finishes.delete([raceId, deviceId]);
}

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
  const request = indexedDB.open(databaseName, 4);
  request.onupgradeneeded = ({ oldVersion }) => {
    if (oldVersion === 0) {
      const store = request.result.createObjectStore(storeName, {
        keyPath: 'sequence',
        autoIncrement: true,
      });
      store.createIndex(clientIndex, 'clientId', { unique: true });
    }
    if (oldVersion < 2) {
      const captures = request.result.createObjectStore(captureStoreName, { keyPath: 'clientId' });
      captures.createIndex(captureSequenceIndex, ['raceId', 'deviceId', 'sequence'], { unique: true });
    }
    if (oldVersion < 3) {
      const finishes = request.result.createObjectStore(finishStoreName, { keyPath: ['raceId', 'deviceId'] });
      if (oldVersion > 0) {
        // An older local database can still have a finish report waiting to sync.
        const pending = request.transaction!.objectStore(storeName).openCursor();
        pending.onsuccess = () => {
          const cursor = pending.result;
          if (!cursor) return;
          const { kind, payload, raceId, clientId } = cursor.value as TimingWrite;
          if (kind === 'device_wave_event' && payload.source === 'device' && typeof payload.deviceId === 'string') {
            if (payload.kind === 'end' && typeof payload.crossingCount === 'number') {
              finishes.put({ raceId, clientId, deviceId: payload.deviceId, crossingCount: payload.crossingCount });
            } else if (payload.kind === 'resume') {
              finishes.delete([raceId, payload.deviceId]);
            }
          }
          cursor.continue();
        };
      }
    }
    if (oldVersion >= 2) {
      const captures = request.transaction!.objectStore(captureStoreName);
      const pending = request.transaction!.objectStore(storeName).openCursor();
      pending.onsuccess = () => {
        const cursor = pending.result;
        if (!cursor) return;
        const { kind, payload, clientId } = cursor.value as TimingWrite;
        const unknown = kind === 'crossing' && payload.version === 1 && unknownCapture(payload);
        if (unknown) {
          const saved = captures.get(clientId);
          saved.onsuccess = () => {
            if (saved.result) captures.put({ ...saved.result, unknown });
          };
        }
        cursor.continue();
      };
    }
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

    async appendCapture(write: TimingCapture, resume?: Omit<DeviceReport, 'raceId' | 'deviceId'>): Promise<void> {
      requireWriteIds(write);
      if (!write.payload.deviceId.trim() || write.payload.source !== 'manual' || write.payload.version !== 1) {
        throw new TypeError('A timing capture needs a device ID and must be an original manual crossing');
      }
      const { clientId, raceId, kind, payload } = structuredClone(write);
      const { deviceId } = payload;
      const resumeReport = resume && { ...resume, raceId, deviceId };
      if (resumeReport) {
        requireDeviceReport(resumeReport, 'resume');
        if (resumeReport.enteredBy !== payload.operatorId || resumeReport.capturedAtMs !== payload.capturedAtMs) {
          throw new TypeError('A capture and its resume must use the same operator and capture time');
        }
      }
      const transaction = database.transaction([storeName, captureStoreName, finishStoreName], 'readwrite', { durability: 'strict' });
      const queue = transaction.objectStore(storeName);
      const captures = transaction.objectStore(captureStoreName);
      const finishes = transaction.objectStore(finishStoreName);
      const finish = finishes.get([raceId, deviceId]);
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
          if (resumeReport && finish.result) queueResume(queue, finishes, resumeReport);
          captures.add({ clientId, raceId, deviceId, sequence, unknown: unknownCapture(payload), measured: measuredCapture(payload) });
          queue.add({ clientId, raceId, kind, payload: { ...payload, deviceSeq: sequence } });
        };
      };
      await committed(transaction);
    },

    async captureDetails(scope: CaptureScope) {
      const captures = database.transaction(captureStoreName).objectStore(captureStoreName);
      const rows: CaptureRecord[] = await requestResult(
        captures.index(captureSequenceIndex).getAll(captureRange(scope.raceId, scope.deviceId)),
      );
      const latest = rows.at(-1);
      return {
        unknowns: rows.flatMap(({ clientId, sequence, unknown, resolutionId, refused, undone }) =>
          unknown?.operatorId === scope.operatorId && !undone
            ? [{ clientId, sequence, ...unknown, resolved: !!resolutionId && !refused, refused: !!refused }]
            : [],
        ),
        undo: latest?.measured?.operatorId === scope.operatorId && !latest.resolutionId
          ? { clientId: latest.clientId, capturedAtMs: latest.measured.capturedAtMs }
          : undefined,
        refusedUndo: rows.some(({ measured, undone, refused }) =>
          measured?.operatorId === scope.operatorId && undone && refused),
      };
    },

    async undoCapture(scope: CaptureScope, captureId: string, revisionId: string, capturedAtMs: number) {
      requireWriteIds({ clientId: revisionId, raceId: scope.raceId });
      if (!Number.isSafeInteger(capturedAtMs) || capturedAtMs < 0) {
        throw new TypeError('Undo needs an epoch time in milliseconds');
      }
      const transaction = database.transaction([captureStoreName, storeName], 'readwrite', { durability: 'strict' });
      const captures = transaction.objectStore(captureStoreName);
      const latest = captures.index(captureSequenceIndex).openCursor(captureRange(scope.raceId, scope.deviceId), 'prev');
      let accepted = false;
      latest.onsuccess = () => {
        const capture: CaptureRecord | undefined = latest.result?.value;
        const original = capture?.measured;
        if (capture?.clientId !== captureId || !original || original.operatorId !== scope.operatorId || capture.resolutionId
          || capturedAtMs < original.capturedAtMs || capturedAtMs - original.capturedAtMs >= undoWindowMs) return;
        transaction.objectStore(storeName).add({
          clientId: revisionId, raceId: scope.raceId, kind: 'crossing',
          payload: {
            ...original, deviceId: scope.deviceId, version: 2, source: 'manual',
            state: 'accepted', deleted: true, capturedAtMs, captureId,
          },
        });
        captures.put({ ...capture, resolutionId: revisionId, undone: true });
        accepted = true;
      };
      await committed(transaction);
      return accepted;
    },

    async markUnresolvedSprint(scope: CaptureScope, captureId: string, revisionId: string, capturedAtMs: number) {
      requireWriteIds({ clientId: revisionId, raceId: scope.raceId });
      if (!Number.isSafeInteger(capturedAtMs) || capturedAtMs < 0) {
        throw new TypeError('A crossing correction needs an epoch time in milliseconds');
      }
      const transaction = database.transaction([captureStoreName, storeName], 'readwrite', { durability: 'strict' });
      const captures = transaction.objectStore(captureStoreName);
      const queue = transaction.objectStore(storeName);
      const saved = captures.get(captureId);
      let accepted = false;
      saved.onsuccess = () => {
        const capture: CaptureRecord | undefined = saved.result;
        if (!capture?.unknown || capture.undone || capture.raceId !== scope.raceId || capture.deviceId !== scope.deviceId
          || capture.unknown.operatorId !== scope.operatorId) return;
        accepted = true;
        if (capture.resolutionId) return;
        queue.add({
          clientId: revisionId, raceId: scope.raceId, kind: 'crossing',
          payload: {
            ...capture.unknown, deviceId: scope.deviceId, version: 2, source: 'manual',
            bib: null, state: 'accepted', deleted: false, unresolvedSprint: true, capturedAtMs, captureId,
          },
        });
        captures.put({ ...capture, resolutionId: revisionId });
      };
      await committed(transaction);
      return accepted;
    },

    async recordRefusedCorrection(write: TimingWrite) {
      const transaction = database.transaction([captureStoreName, storeName], 'readwrite', { durability: 'strict' });
      const captures = transaction.objectStore(captureStoreName);
      const queue = transaction.objectStore(storeName);
      const saved = captures.get(String(write.payload.captureId));
      const key = queue.index(clientIndex).getKey(write.clientId);
      key.onsuccess = () => {
        if (key.result === undefined) return;
        const capture: CaptureRecord | undefined = saved.result;
        if (capture?.resolutionId !== write.clientId) {
          transaction.abort();
          return;
        }
        captures.put({ ...capture, refused: true });
        queue.delete(key.result);
      };
      await committed(transaction);
    },

    async appendDeviceFinishReport(report: DeviceReport): Promise<void> {
      requireDeviceReport(report);
      const { clientId, raceId, deviceId, capturedAtMs, enteredBy } = report;

      // Share the capture transaction's stores so the count and queue order agree.
      const transaction = database.transaction([storeName, captureStoreName, finishStoreName], 'readwrite', { durability: 'strict' });
      const queue = transaction.objectStore(storeName);
      const finishes = transaction.objectStore(finishStoreName);
      const captures = transaction.objectStore(captureStoreName).index(captureSequenceIndex);
      const scope = captureRange(raceId, deviceId);
      const count = captures.count(scope);
      const previous = finishes.get([raceId, deviceId]);
      const queued = queue.index(clientIndex).getKey(clientId);
      const latest = captures.openCursor(scope, 'prev');
      latest.onsuccess = () => {
        if (queued.result !== undefined || previous.result?.clientId === clientId) return;
        queue.add({
          clientId,
          raceId,
          kind: 'device_wave_event',
          payload: {
            deviceId, enteredBy, capturedAtMs, source: 'device', kind: 'end',
            crossingCount: count.result,
            lastSeq: latest.result?.value.sequence ?? 0,
          },
        });
        finishes.put({ clientId, raceId, deviceId, crossingCount: count.result });
      };
      await committed(transaction);
    },

    async deviceFinish(raceId: string, deviceId: string): Promise<(DeviceFinish & { undoneCount?: number }) | undefined> {
      const transaction = database.transaction([finishStoreName, captureStoreName]);
      const finishes = transaction.objectStore(finishStoreName);
      const captures = transaction.objectStore(captureStoreName).index(captureSequenceIndex);
      return new Promise((resolve, reject) => {
        const saved = finishes.get([raceId, deviceId]);
        saved.onerror = () => reject(saved.error);
        saved.onsuccess = () => {
          const finish: DeviceFinish | undefined = saved.result;
          if (!finish || finish.crossingCount === 0) {
            resolve(finish);
            return;
          }
          const history = captures.getAll(captureRange(raceId, deviceId), finish.crossingCount);
          history.onerror = () => reject(history.error);
          history.onsuccess = () => {
            const rows: CaptureRecord[] = history.result;
            // An older restored report can predate the device's saved capture history.
            const undoneCount = rows.length === finish.crossingCount
              ? rows.filter(({ undone, refused }) => undone && !refused).length
              : 0;
            resolve(undoneCount ? { ...finish, undoneCount } : finish);
          };
        };
      });
    },

    async appendDeviceResume(report: DeviceReport): Promise<void> {
      requireDeviceReport(report, 'resume');
      const transaction = database.transaction([storeName, finishStoreName], 'readwrite', { durability: 'strict' });
      const queue = transaction.objectStore(storeName);
      const finishes = transaction.objectStore(finishStoreName);
      const finish = finishes.get([report.raceId, report.deviceId]);
      finish.onsuccess = () => {
        if (finish.result) queueResume(queue, finishes, report);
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
