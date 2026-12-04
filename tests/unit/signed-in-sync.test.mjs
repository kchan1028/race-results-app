import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/client/outbox/signed-in.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { startSignedInTimingSync } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

const session = { user: { id: 'timer' } };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function harness({ flush = async () => ({ status: 'complete', acknowledged: 0 }) } = {}) {
  const auth = { listener: null, unsubscribed: false };
  auth.onAuthStateChange = (listener) => {
    auth.listener = listener;
    return { data: { subscription: { unsubscribe: () => { auth.unsubscribed = true; } } } };
  };
  const connection = new EventTarget();
  connection.navigator = { onLine: true };
  const sync = { calls: 0, async flush() { sync.calls += 1; return flush(); } };
  const statuses = [];
  const timing = startSignedInTimingSync({ auth, sync, connection, onStatus: (status) => statuses.push(status) });
  return { auth, connection, sync, statuses, timing };
}

test('holds queued writes until a timer signs in, then sends them', async () => {
  const { auth, sync, statuses, timing } = harness();
  auth.listener('INITIAL_SESSION', null);
  assert.deepEqual(await timing.flush(), { status: 'signed-out' });
  assert.equal(sync.calls, 0);

  auth.listener('SIGNED_IN', session);
  await settle();
  assert.equal(sync.calls, 1);
  assert.deepEqual(statuses.at(-1), { status: 'complete', acknowledged: 0 });

  auth.listener('SIGNED_OUT', null);
  await settle();
  assert.equal(sync.calls, 1);
  assert.deepEqual(statuses.at(-1), { status: 'signed-out' });
});

test('waits while offline and sends when the connection returns', async () => {
  const { auth, connection, sync, timing } = harness();
  connection.navigator.onLine = false;
  auth.listener('INITIAL_SESSION', session);
  assert.deepEqual(await timing.flush(), { status: 'offline' });
  assert.equal(sync.calls, 0);

  connection.navigator.onLine = true;
  connection.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(sync.calls, 1);
});

test('reports a failed attempt and keeps listening', async () => {
  const error = new Error('outbox unavailable');
  const { auth, connection, sync, statuses } = harness({ flush: async () => { throw error; } });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  assert.deepEqual(statuses.at(-1), { status: 'failed', error });

  connection.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(sync.calls, 2);
});

test('stop removes the auth and connection listeners', async () => {
  const { auth, connection, sync, timing } = harness();
  auth.listener('INITIAL_SESSION', session);
  await settle();
  timing.stop();
  connection.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(auth.unsubscribed, true);
  assert.deepEqual(await timing.flush(), { status: 'stopped' });
  assert.equal(sync.calls, 1);
});

test('a send that finishes after sign-out does not report over the signed-out status', async () => {
  let finish;
  const { auth, statuses } = harness({ flush: () => new Promise((resolve) => { finish = resolve; }) });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  auth.listener('SIGNED_OUT', null);
  await settle();
  finish({ status: 'complete', acknowledged: 1 });
  await settle();
  assert.deepEqual(statuses, [{ status: 'signed-out' }]);
});
