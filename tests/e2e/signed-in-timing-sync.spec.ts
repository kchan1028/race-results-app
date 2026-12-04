// @covers src/client/outbox/signed-in.ts
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import ts from 'typescript';

const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 };
const syncSource = ts.transpileModule(readFileSync('src/client/outbox/sync.ts', 'utf8'), { compilerOptions }).outputText;
const signedInSource = ts.transpileModule(readFileSync('src/client/outbox/signed-in.ts', 'utf8'), { compilerOptions }).outputText;

if (!signedInSource.includes("from './sync'")) {
  throw new Error('signed-in.ts no longer imports ./sync; update the browser harness');
}

type StatusView =
  | { status: 'complete'; acknowledged: number }
  | { status: 'blocked'; acknowledged: number; clientId: string; errorMessage: string }
  | { status: 'failed'; errorMessage: string }
  | { status: 'signed-out' }
  | { status: 'offline' }
  | { status: 'stopped' }
  | { status: 'account-changed' };

type RawStatus = {
  status: string;
  acknowledged?: number;
  clientId?: string;
  error?: unknown;
};

type QueueSpec = { clientId: string; writer: string; kind?: 'crossing' | 'device_wave_event' };

type QueuedWrite = {
  clientId: string;
  raceId: string;
  kind: 'crossing' | 'device_wave_event';
  payload: { operatorId?: string; enteredBy?: string };
};

type Session = {
  auth: {
    listener: (event: string, session: { user: { id: string } } | null) => void;
    unsubscribed: boolean;
  };
  connection: EventTarget & { navigator: { onLine: boolean } };
  queue: { ids: () => string[] };
  sent: string[];
  statuses: StatusView[];
  timing: { flush: () => Promise<RawStatus>; stop: () => void };
  releaseAll: () => Promise<void>;
  settle: () => Promise<void>;
  view: (status: RawStatus) => StatusView;
  waitFor: (predicate: () => boolean) => Promise<void>;
};

type SignedInHost = {
  __unhandledRejections: string[];
  __startSignedIn: (options: {
    specs: QueueSpec[];
    onLine?: boolean;
    sendTimeoutMs?: number;
    hold?: boolean;
    send?: (write: QueuedWrite) => Promise<void> | void;
    onStatus?: (status: StatusView) => void;
    pendingError?: () => Error | undefined;
  }) => Session;
};

const timer = { user: { id: 'timer' } };

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async ({ syncText, signedInText }) => {
    const syncUrl = URL.createObjectURL(new Blob([syncText], { type: 'text/javascript' }));
    const signedInUrl = URL.createObjectURL(new Blob([
      signedInText.replace("from './sync'", `from '${syncUrl}'`),
    ], { type: 'text/javascript' }));
    type StartFn = (options: {
      auth: {
        onAuthStateChange: (listener: (event: string, session: { user: { id: string } } | null) => void) => {
          data: { subscription: { unsubscribe: () => void } };
        };
      };
      outbox: { pending: () => Promise<QueuedWrite[]>; removeAcknowledged: (clientId: string) => Promise<void> };
      send: (write: QueuedWrite) => Promise<void> | void;
      connection: EventTarget & { navigator: { onLine: boolean } };
      onStatus: (status: RawStatus) => void;
      sendTimeoutMs?: number;
    }) => { flush: () => Promise<RawStatus>; stop: () => void };
    const imported = await import(signedInUrl) as { startSignedInTimingSync: StartFn };
    URL.revokeObjectURL(syncUrl);
    URL.revokeObjectURL(signedInUrl);

    const unhandled: string[] = [];
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason as unknown;
      unhandled.push(reason instanceof Error ? reason.message : String(reason));
    });

    function view(status: RawStatus): StatusView {
      if (status.status === 'blocked') {
        const error = status.error;
        return {
          status: 'blocked',
          acknowledged: status.acknowledged ?? 0,
          clientId: status.clientId ?? '',
          errorMessage: error instanceof Error ? error.message : String(error),
        };
      }
      if (status.status === 'failed') {
        const error = status.error;
        return { status: 'failed', errorMessage: error instanceof Error ? error.message : String(error) };
      }
      if (status.status === 'complete') return { status: 'complete', acknowledged: status.acknowledged ?? 0 };
      if (
        status.status === 'signed-out'
        || status.status === 'offline'
        || status.status === 'stopped'
        || status.status === 'account-changed'
      ) {
        return { status: status.status };
      }
      throw new Error(`Unexpected sync status: ${status.status}`);
    }

    const host = window as unknown as Window & SignedInHost & {
      startSignedInTimingSync: (typeof imported)['startSignedInTimingSync'];
    };
    host.__unhandledRejections = unhandled;
    host.startSignedInTimingSync = imported.startSignedInTimingSync;
    host.__startSignedIn = (options) => {
      const sent: string[] = [];
      const statuses: StatusView[] = [];
      const releases: Array<() => void> = [];
      const auth = {
        listener: (_event: string, _session: { user: { id: string } } | null) => {},
        unsubscribed: false,
        onAuthStateChange(listener: (event: string, session: { user: { id: string } } | null) => void) {
          auth.listener = listener;
          return { data: { subscription: { unsubscribe() { auth.unsubscribed = true; } } } };
        },
      };
      const connection = new EventTarget() as EventTarget & { navigator: { onLine: boolean } };
      connection.navigator = { onLine: options.onLine ?? true };
      const writes = options.specs.map((spec) => (
        spec.kind === 'device_wave_event'
          ? { clientId: spec.clientId, raceId: 'wave', kind: 'device_wave_event' as const, payload: { enteredBy: spec.writer } }
          : { clientId: spec.clientId, raceId: 'wave', kind: 'crossing' as const, payload: { operatorId: spec.writer } }
      ));
      const queue = {
        ids: () => writes.map((write) => write.clientId),
        async pending() {
          const error = options.pendingError?.();
          if (error) throw error;
          return writes.map((write) => ({ ...write, payload: { ...write.payload } }));
        },
        async removeAcknowledged(clientId: string) {
          const index = writes.findIndex((write) => write.clientId === clientId);
          if (index !== -1) writes.splice(index, 1);
        },
      };
      const timing = host.startSignedInTimingSync({
        auth,
        outbox: queue,
        connection,
        sendTimeoutMs: options.sendTimeoutMs,
        send: (write) => {
          sent.push(write.clientId);
          if (options.send) return options.send(write);
          if (options.hold) return new Promise<void>((resolve) => { releases.push(resolve); });
          return Promise.resolve();
        },
        onStatus: (status) => {
          const viewed = view(status as RawStatus);
          statuses.push(viewed);
          options.onStatus?.(viewed);
        },
      });
      return {
        auth,
        connection,
        queue,
        sent,
        statuses,
        timing,
        async releaseAll() {
          while (releases.length > 0) {
            releases.shift()?.();
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        },
        settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
        view,
        async waitFor(predicate: () => boolean) {
          const deadline = Date.now() + 1000;
          while (!predicate()) {
            if (Date.now() >= deadline) throw new Error('timed out waiting for sync');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        },
      };
    };
  }, { syncText: syncSource, signedInText: signedInSource });
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as Window & SignedInHost).__startSignedIn)).toBe('function');
});

test('a signed-out queue waits, and sign-in sends only that timer\'s writes @smoke', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      specs: [
        { clientId: 'timer-crossing', writer: 'timer' },
        { clientId: 'other-crossing', writer: 'other' },
        { clientId: 'timer-report', writer: 'timer', kind: 'device_wave_event' },
        { clientId: 'other-report', writer: 'other', kind: 'device_wave_event' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', null);
    const signedOut = session.view(await session.timing.flush());
    const beforeSignIn = { signedOut, sent: [...session.sent], pending: session.queue.ids() };

    session.auth.listener('SIGNED_IN', account);
    await session.settle();
    const afterTimer = { statuses: [...session.statuses], sent: [...session.sent], pending: session.queue.ids() };

    session.auth.listener('SIGNED_IN', { user: { id: 'other' } });
    await session.settle();
    return {
      beforeSignIn,
      afterTimer,
      afterOther: { statuses: [...session.statuses], sent: [...session.sent], pending: session.queue.ids() },
    };
  }, timer);

  expect(observed.beforeSignIn).toEqual({
    signedOut: { status: 'signed-out' },
    sent: [],
    pending: ['timer-crossing', 'other-crossing', 'timer-report', 'other-report'],
  });
  expect(observed.afterTimer).toEqual({
    statuses: [
      { status: 'signed-out' },
      { status: 'signed-out' },
      { status: 'complete', acknowledged: 2 },
    ],
    sent: ['timer-crossing', 'timer-report'],
    pending: ['other-crossing', 'other-report'],
  });
  expect(observed.afterOther).toEqual({
    statuses: [
      { status: 'signed-out' },
      { status: 'signed-out' },
      { status: 'complete', acknowledged: 2 },
      { status: 'complete', acknowledged: 2 },
    ],
    sent: ['timer-crossing', 'timer-report', 'other-crossing', 'other-report'],
    pending: [],
  });
});

test('an offline queue waits until the browser comes back online @smoke', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    const offline = session.view(await session.timing.flush());
    const whileOffline = { offline, sent: [...session.sent], pending: session.queue.ids() };

    session.connection.navigator.onLine = true;
    await session.settle();
    const withoutEvent = { sent: [...session.sent], pending: session.queue.ids() };

    session.connection.dispatchEvent(new Event('online'));
    await session.settle();
    return {
      whileOffline,
      withoutEvent,
      afterOnline: { statuses: [...session.statuses], sent: [...session.sent], pending: session.queue.ids() },
    };
  }, timer);

  expect(observed.whileOffline).toEqual({
    offline: { status: 'offline' },
    sent: [],
    pending: ['first', 'second'],
  });
  expect(observed.withoutEvent).toEqual({ sent: [], pending: ['first', 'second'] });
  expect(observed.afterOnline).toEqual({
    statuses: [
      { status: 'offline' },
      { status: 'offline' },
      { status: 'complete', acknowledged: 2 },
    ],
    sent: ['first', 'second'],
    pending: [],
  });
});

test('an account switch sends only the new account\'s writes and keeps the rest queued @smoke', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      hold: true,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
        { clientId: 'third', writer: 'next-timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.auth.listener('SIGNED_IN', { user: { id: 'next-timer' } });
    await session.releaseAll();
    const afterSwitch = {
      statuses: [...session.statuses],
      sent: [...session.sent],
      pending: session.queue.ids(),
    };

    session.auth.listener('SIGNED_IN', account);
    await session.settle();
    await session.releaseAll();
    const drained = session.view(await session.timing.flush());
    return {
      afterSwitch,
      drained,
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.afterSwitch).toEqual({
    statuses: [{ status: 'complete', acknowledged: 1 }],
    sent: ['first', 'third'],
    pending: ['second'],
  });
  expect(observed.drained).toEqual({ status: 'complete', acknowledged: 0 });
  expect(observed.sent).toEqual(['first', 'third', 'second']);
  expect(observed.pending).toEqual([]);
});

test('a manual flush interrupted by an account switch reports the account change', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      hold: true,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.connection.navigator.onLine = true;
    const running = session.timing.flush();
    await session.settle();
    session.auth.listener('SIGNED_IN', { user: { id: 'next-timer' } });
    await session.releaseAll();
    return {
      result: session.view(await running),
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.result).toEqual({ status: 'account-changed' });
  expect(observed.sent).toEqual(['first']);
  expect(observed.pending).toEqual(['second']);
});

test('a token refresh for the same account does not interrupt the running flush', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      hold: true,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.connection.navigator.onLine = true;
    const running = session.timing.flush();
    await session.settle();
    session.auth.listener('TOKEN_REFRESHED', account);
    await session.releaseAll();
    return {
      result: session.view(await running),
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.result).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.sent).toEqual(['first', 'second']);
  expect(observed.pending).toEqual([]);
});

test('going offline mid-flush holds the next write until the connection returns', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      hold: true,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.connection.navigator.onLine = false;
    await session.releaseAll();
    const paused = {
      statuses: [...session.statuses],
      sent: [...session.sent],
      pending: session.queue.ids(),
    };

    session.connection.navigator.onLine = true;
    session.connection.dispatchEvent(new Event('online'));
    await session.settle();
    await session.releaseAll();
    return {
      paused,
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.paused).toEqual({
    statuses: [{ status: 'offline' }],
    sent: ['first'],
    pending: ['second'],
  });
  expect(observed.sent).toEqual(['first', 'second']);
  expect(observed.pending).toEqual([]);
});

test('a send that never answers times out and stays queued', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    let hang = true;
    const session = host.__startSignedIn({
      sendTimeoutMs: 40,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
      send: () => {
        if (hang) return new Promise<void>(() => {});
        return Promise.resolve();
      },
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.waitFor(() => session.statuses.at(-1)?.status === 'blocked');
    const timedOut = {
      statuses: [...session.statuses],
      sent: [...session.sent],
      pending: session.queue.ids(),
    };

    hang = false;
    const retried = session.view(await session.timing.flush());
    return {
      timedOut,
      retried,
      sent: [...session.sent],
      pending: session.queue.ids(),
      unhandled: [...host.__unhandledRejections],
    };
  }, timer);

  expect(observed.timedOut).toEqual({
    statuses: [{
      status: 'blocked',
      acknowledged: 0,
      clientId: 'first',
      errorMessage: 'Timing write timed out',
    }],
    sent: ['first'],
    pending: ['first', 'second'],
  });
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.sent).toEqual(['first', 'first', 'second']);
  expect(observed.pending).toEqual([]);
  expect(observed.unhandled).toEqual([]);
});

test('a sign-out during a hung send is reported at once and is not replaced', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      sendTimeoutMs: 40,
      specs: [{ clientId: 'first', writer: 'timer' }],
      send: () => new Promise<void>(() => {}),
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.connection.navigator.onLine = true;
    const running = session.timing.flush();
    await session.settle();
    session.auth.listener('SIGNED_OUT', null);
    const immediate = session.statuses.at(-1) ?? null;
    const result = session.view(await Promise.race([
      running,
      new Promise<RawStatus>((_, reject) => setTimeout(() => reject(new Error('flush did not settle')), 1000)),
    ]));
    await new Promise((resolve) => setTimeout(resolve, 80));
    return {
      immediate,
      result,
      statuses: [...session.statuses],
      sent: [...session.sent],
      pending: session.queue.ids(),
      unhandled: [...host.__unhandledRejections],
    };
  }, timer);

  expect(observed.immediate).toEqual({ status: 'signed-out' });
  expect(observed.result).toEqual({ status: 'signed-out' });
  expect(observed.statuses).toEqual([
    { status: 'offline' },
    { status: 'signed-out' },
  ]);
  expect(observed.sent).toEqual(['first']);
  expect(observed.pending).toEqual(['first']);
  expect(observed.unhandled).toEqual([]);
});

test('a send that throws synchronously is reported and leaves no timeout behind', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    let throwOnce = true;
    const session = host.__startSignedIn({
      sendTimeoutMs: 40,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
      send: () => {
        if (throwOnce) {
          throwOnce = false;
          throw new Error('bad write');
        }
      },
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    const thrown = {
      statuses: [...session.statuses],
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
    await new Promise((resolve) => setTimeout(resolve, 80));
    const statusesAfterWait = [...session.statuses];
    const retried = session.view(await session.timing.flush());
    return {
      thrown,
      statusesAfterWait,
      retried,
      sent: [...session.sent],
      pending: session.queue.ids(),
      unhandled: [...host.__unhandledRejections],
    };
  }, timer);

  expect(observed.thrown).toEqual({
    statuses: [{
      status: 'blocked',
      acknowledged: 0,
      clientId: 'first',
      errorMessage: 'bad write',
    }],
    sent: ['first'],
    pending: ['first', 'second'],
  });
  expect(observed.statusesAfterWait).toEqual(observed.thrown.statuses);
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.sent).toEqual(['first', 'first', 'second']);
  expect(observed.pending).toEqual([]);
  expect(observed.unhandled).toEqual([]);
});

test('stop removes the listeners and refuses later sends', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.timing.stop();
    session.connection.navigator.onLine = true;
    session.connection.dispatchEvent(new Event('online'));
    await session.settle();
    return {
      unsubscribed: session.auth.unsubscribed,
      result: session.view(await session.timing.flush()),
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.unsubscribed).toBe(true);
  expect(observed.result).toEqual({ status: 'stopped' });
  expect(observed.sent).toEqual([]);
  expect(observed.pending).toEqual(['first', 'second']);
});

test('a failed attempt is reported and a later flush still sends', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    let fail = true;
    const session = host.__startSignedIn({
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
      pendingError: () => (fail ? new Error('outbox unavailable') : undefined),
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    const failed = { statuses: [...session.statuses], sent: [...session.sent], pending: session.queue.ids() };
    fail = false;
    const retried = session.view(await session.timing.flush());
    return { failed, retried, sent: [...session.sent], pending: session.queue.ids() };
  }, timer);

  expect(observed.failed).toEqual({
    statuses: [{ status: 'failed', errorMessage: 'outbox unavailable' }],
    sent: [],
    pending: ['first', 'second'],
  });
  expect(observed.retried).toEqual({ status: 'complete', acknowledged: 2 });
  expect(observed.sent).toEqual(['first', 'second']);
  expect(observed.pending).toEqual([]);
});

test('a throwing status listener does not stop later flushes', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    let throwOnce = true;
    const swallowed = host.__startSignedIn({
      specs: [{ clientId: 'first', writer: 'timer' }],
      onStatus: () => {
        if (throwOnce) {
          throwOnce = false;
          throw new Error('listener failed');
        }
      },
    });
    let listenerThrew = false;
    try {
      swallowed.auth.listener('INITIAL_SESSION', null);
    } catch {
      listenerThrew = true;
    }
    swallowed.auth.listener('SIGNED_IN', account);
    await swallowed.settle();
    const afterSignIn = {
      listenerThrew,
      pending: swallowed.queue.ids(),
      followUp: swallowed.view(await swallowed.timing.flush()),
    };

    let throwOnComplete = true;
    const failing = host.__startSignedIn({
      onLine: false,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
      onStatus: (status) => {
        if (status.status === 'complete' && throwOnComplete) {
          throwOnComplete = false;
          throw new Error('listener failed');
        }
      },
    });
    failing.auth.listener('INITIAL_SESSION', account);
    await failing.settle();
    failing.connection.navigator.onLine = true;
    let thrown = '';
    try {
      await failing.timing.flush();
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }
    const followUp = failing.view(await failing.timing.flush());
    return {
      afterSignIn,
      thrown,
      pending: failing.queue.ids(),
      followUp,
      unhandled: [...host.__unhandledRejections],
    };
  }, timer);

  expect(observed.afterSignIn).toEqual({
    listenerThrew: false,
    pending: [],
    followUp: { status: 'complete', acknowledged: 0 },
  });
  expect(observed.thrown).toBe('listener failed');
  expect(observed.pending).toEqual([]);
  expect(observed.followUp).toEqual({ status: 'complete', acknowledged: 0 });
  expect(observed.unhandled).toEqual([]);
});

test('a flush queued by one account reports the change instead of sending the next account\'s writes', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      hold: true,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
        { clientId: 'third', writer: 'next-timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    const queuedByTimer = session.timing.flush();
    session.auth.listener('SIGNED_IN', { user: { id: 'next-timer' } });
    await session.releaseAll();
    return {
      result: session.view(await queuedByTimer),
      sent: [...session.sent],
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.result).toEqual({ status: 'account-changed' });
  expect(observed.sent).toEqual(['first', 'third']);
  expect(observed.pending).toEqual(['second']);
});

test('a flush whose last send outlives the session reports the change, not completion', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      hold: true,
      specs: [{ clientId: 'only', writer: 'timer' }],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.connection.navigator.onLine = true;
    const running = session.timing.flush();
    await session.settle();
    session.auth.listener('SIGNED_OUT', null);
    await session.releaseAll();
    const signedOut = {
      result: session.view(await running),
      sent: [...session.sent],
      pending: session.queue.ids(),
    };

    const stopped = host.__startSignedIn({
      hold: true,
      specs: [{ clientId: 'only', writer: 'timer' }],
    });
    stopped.auth.listener('INITIAL_SESSION', account);
    const stopping = stopped.timing.flush();
    await stopped.settle();
    stopped.timing.stop();
    await stopped.releaseAll();
    return {
      signedOut,
      stopped: stopped.view(await stopping),
      stoppedSent: [...stopped.sent],
      stoppedPending: stopped.queue.ids(),
    };
  }, timer);

  expect(observed.signedOut).toEqual({
    result: { status: 'signed-out' },
    sent: ['only'],
    pending: [],
  });
  expect(observed.stopped).toEqual({ status: 'stopped' });
  expect(observed.stoppedSent).toEqual(['only']);
  expect(observed.stoppedPending).toEqual([]);
});

test('signing out and back in as the same timer ends the running flush', async ({ page }) => {
  const observed = await page.evaluate(async (account) => {
    const host = window as unknown as Window & SignedInHost;
    const session = host.__startSignedIn({
      onLine: false,
      hold: true,
      specs: [
        { clientId: 'first', writer: 'timer' },
        { clientId: 'second', writer: 'timer' },
      ],
    });
    session.auth.listener('INITIAL_SESSION', account);
    await session.settle();
    session.connection.navigator.onLine = true;
    const running = session.timing.flush();
    await session.settle();
    session.auth.listener('SIGNED_OUT', null);
    session.auth.listener('SIGNED_IN', account);
    await session.releaseAll();
    return {
      result: session.view(await running),
      firstSends: session.sent.filter((id) => id === 'first'),
      secondSends: session.sent.filter((id) => id === 'second'),
      pending: session.queue.ids(),
    };
  }, timer);

  expect(observed.result).toEqual({ status: 'account-changed' });
  expect(observed.firstSends).toEqual(['first']);
  expect(observed.secondSends).toEqual(['second']);
  expect(observed.pending).toEqual([]);
});
