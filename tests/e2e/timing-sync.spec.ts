// @covers src/client/outbox/**
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import ts from 'typescript';

const moduleSource = ts.transpileModule(readFileSync('src/client/outbox/sync.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;

type ClientWrite = { clientId: string };

type SyncView =
  | { status: 'complete'; acknowledged: number }
  | { status: 'blocked'; acknowledged: number; clientId: string; errorMessage: string };

type RawSyncResult =
  | { status: 'complete'; acknowledged: number }
  | { status: 'blocked'; acknowledged: number; clientId: string; error: unknown };

type TimingHost = {
  __syncView: (result: RawSyncResult) => SyncView;
  __createTimingSync: (
    outbox: {
      writes: ClientWrite[];
      pending: () => Promise<ClientWrite[]>;
      removeAcknowledged: (clientId: string) => Promise<void>;
    },
    send: (write: ClientWrite) => Promise<void>,
  ) => {
    flush: () => Promise<RawSyncResult>;
  };
  __timingOutbox: (clientIds: string[]) => {
    writes: ClientWrite[];
    pending: () => Promise<ClientWrite[]>;
    removeAcknowledged: (clientId: string) => Promise<void>;
  };
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (source) => {
    const harness = `${source}
window.__createTimingSync = createTimingSync;
window.__syncView = (result) => {
  if (result.status === 'complete') {
    return { status: 'complete', acknowledged: result.acknowledged };
  }
  const errorMessage = result.error instanceof Error ? result.error.message : String(result.error);
  return {
    status: 'blocked',
    acknowledged: result.acknowledged,
    clientId: result.clientId,
    errorMessage,
  };
};
window.__timingOutbox = (clientIds) => {
  const writes = clientIds.map((clientId) => ({ clientId }));
  return {
    writes,
    async pending() {
      return writes.map((write) => ({ ...write }));
    },
    async removeAcknowledged(clientId) {
      const index = writes.findIndex((write) => write.clientId === clientId);
      if (index !== -1) writes.splice(index, 1);
    },
  };
};
`;
    const url = URL.createObjectURL(new Blob([harness], { type: 'text/javascript' }));
    await import(url);
  }, moduleSource);
  await expect.poll(() => page.evaluate(() => typeof (window as typeof window & TimingHost).__createTimingSync)).toBe('function');
});

test('a lost receipt keeps the crossing and later writes queued, then retries them in order @smoke', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const outbox = host.__timingOutbox(['crossing', 'correction', 'end-report']);
    const attempts: string[] = [];
    let lostReceipt = true;
    const timingSync = host.__createTimingSync(outbox, async (write) => {
      attempts.push(write.clientId);
      if (lostReceipt) {
        lostReceipt = false;
        throw new Error('Connection closed before receipt');
      }
    });

    const blocked = host.__syncView(await timingSync.flush());
    const pendingAfterLoss = outbox.writes.map((write) => write.clientId);
    const attemptsAfterLoss = [...attempts];
    const retried = host.__syncView(await timingSync.flush());

    return {
      blocked,
      pendingAfterLoss,
      attemptsAfterLoss,
      retried,
      attempts,
      pendingAfterRetry: outbox.writes.map((write) => write.clientId),
    };
  });

  expect(observed.blocked).toEqual({
    status: 'blocked',
    acknowledged: 0,
    clientId: 'crossing',
    errorMessage: 'Connection closed before receipt',
  });
  expect(observed.pendingAfterLoss).toEqual(['crossing', 'correction', 'end-report']);
  expect(observed.attemptsAfterLoss).toEqual(['crossing']);
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 3 });
  expect(observed.attempts).toEqual(['crossing', 'crossing', 'correction', 'end-report']);
  expect(observed.pendingAfterRetry).toEqual([]);
});

test('a failed send after an acknowledgment holds the failed write and does not send later writes @smoke', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const outbox = host.__timingOutbox(['crossing', 'correction', 'end-report']);
    const attempts: string[] = [];
    let lostReceipt = true;
    const timingSync = host.__createTimingSync(outbox, async (write) => {
      attempts.push(write.clientId);
      if (write.clientId === 'correction' && lostReceipt) {
        lostReceipt = false;
        throw new Error('Connection closed before receipt');
      }
    });

    const blocked = host.__syncView(await timingSync.flush());
    const pendingAfterFailure = outbox.writes.map((write) => write.clientId);
    const attemptsAfterFailure = [...attempts];
    const retried = host.__syncView(await timingSync.flush());

    return { blocked, pendingAfterFailure, attemptsAfterFailure, retried, attempts, pending: outbox.writes.map((write) => write.clientId) };
  });

  expect(observed.blocked).toEqual({
    status: 'blocked',
    acknowledged: 1,
    clientId: 'correction',
    errorMessage: 'Connection closed before receipt',
  });
  expect(observed.pendingAfterFailure).toEqual(['correction', 'end-report']);
  expect(observed.attemptsAfterFailure).toEqual(['crossing', 'correction']);
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.attempts).toEqual(['crossing', 'correction', 'correction', 'end-report']);
  expect(observed.pending).toEqual([]);
});

test('flush waits for the server receipt and local removal before sending the next write', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const outbox = host.__timingOutbox(['crossing', 'correction']);
    const removeAcknowledged = outbox.removeAcknowledged.bind(outbox);
    let releaseRemoval: () => void = () => {};
    const removalHeld = new Promise<void>((resolve) => {
      releaseRemoval = resolve;
    });
    let markRemovalStarted: () => void = () => {};
    const removalStarted = new Promise<void>((resolve) => {
      markRemovalStarted = resolve;
    });
    outbox.removeAcknowledged = async (clientId) => {
      if (clientId === 'crossing') {
        markRemovalStarted();
        await removalHeld;
      }
      await removeAcknowledged(clientId);
    };

    const attempts: string[] = [];
    const timingSync = host.__createTimingSync(outbox, async (write) => {
      attempts.push(write.clientId);
    });
    const flush = timingSync.flush();
    await removalStarted;

    const whileRemovalPending = {
      attempts: [...attempts],
      pending: outbox.writes.map((write) => write.clientId),
    };
    releaseRemoval();
    const result = host.__syncView(await flush);

    return { whileRemovalPending, result, attempts, pending: outbox.writes.map((write) => write.clientId) };
  });

  expect(observed.whileRemovalPending).toEqual({
    attempts: ['crossing'],
    pending: ['crossing', 'correction'],
  });
  expect(observed.result).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.attempts).toEqual(['crossing', 'correction']);
  expect(observed.pending).toEqual([]);
});

test('overlapping flush calls share one attempt and a later flush sends a new write', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const outbox = host.__timingOutbox(['crossing', 'correction']);
    const readPending = outbox.pending.bind(outbox);
    let pendingReads = 0;
    outbox.pending = async () => {
      pendingReads += 1;
      return readPending();
    };

    let releaseReceipt: () => void = () => {};
    const receipt = new Promise<void>((resolve) => {
      releaseReceipt = resolve;
    });
    let markSendStarted: () => void = () => {};
    const sendStarted = new Promise<void>((resolve) => {
      markSendStarted = resolve;
    });
    const attempts: string[] = [];
    const timingSync = host.__createTimingSync(outbox, async (write) => {
      attempts.push(write.clientId);
      if (write.clientId === 'crossing') {
        markSendStarted();
        await receipt;
      }
    });

    const first = timingSync.flush();
    const second = timingSync.flush();
    await sendStarted;
    const whileWaiting = {
      sharedAttempt: first === second,
      pendingReads,
      attempts: [...attempts],
      pending: outbox.writes.map((write) => write.clientId),
    };
    releaseReceipt();
    const firstResult = host.__syncView(await first);
    const secondResult = host.__syncView(await second);
    outbox.writes.push({ clientId: 'late' });
    const followUp = host.__syncView(await timingSync.flush());

    return {
      whileWaiting,
      firstResult,
      secondResult,
      followUp,
      pendingReads,
      attempts,
      pending: outbox.writes.map((write) => write.clientId),
    };
  });

  expect(observed.whileWaiting).toEqual({
    sharedAttempt: true,
    pendingReads: 1,
    attempts: ['crossing'],
    pending: ['crossing', 'correction'],
  });
  expect(observed.firstResult).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.secondResult).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.followUp).toEqual({ status: 'complete', acknowledged: 1 });
  expect(observed.pendingReads).toBe(2);
  expect(observed.attempts).toEqual(['crossing', 'correction', 'late']);
  expect(observed.pending).toEqual([]);
});

test('a failed local removal keeps the accepted write queued ahead of later writes', async ({ page }) => {
  const observed = await page.evaluate(async () => {
    const host = window as typeof window & TimingHost;
    const outbox = host.__timingOutbox(['crossing', 'correction']);
    const removeAcknowledged = outbox.removeAcknowledged.bind(outbox);
    let failRemoval = true;
    outbox.removeAcknowledged = async (clientId) => {
      if (failRemoval) {
        failRemoval = false;
        throw new Error('Storage transaction aborted');
      }
      await removeAcknowledged(clientId);
    };

    const attempts: string[] = [];
    const timingSync = host.__createTimingSync(outbox, async (write) => {
      attempts.push(write.clientId);
    });
    const blocked = host.__syncView(await timingSync.flush());
    const pendingAfterFailure = outbox.writes.map((write) => write.clientId);
    const retried = host.__syncView(await timingSync.flush());

    return { blocked, pendingAfterFailure, retried, attempts, pending: outbox.writes.map((write) => write.clientId) };
  });

  expect(observed.blocked).toEqual({
    status: 'blocked',
    acknowledged: 0,
    clientId: 'crossing',
    errorMessage: 'Storage transaction aborted',
  });
  expect(observed.pendingAfterFailure).toEqual(['crossing', 'correction']);
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.attempts).toEqual(['crossing', 'crossing', 'correction']);
  expect(observed.pending).toEqual([]);
});
