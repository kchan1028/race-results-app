import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function transpile(file) {
  const source = readFileSync(new URL(`../../src/client/outbox/${file}`, import.meta.url), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const dataUrl = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const { startSignedInTimingSync } = await import(
  dataUrl(transpile('signed-in.ts').replace("from './sync'", `from '${dataUrl(transpile('sync.ts'))}'`))
);

const session = { user: { id: 'timer' } };
const settle = () => new Promise((resolve) => setImmediate(resolve));

// Queued crossings belong to 'timer' unless the client ID names another writer ('writer:id').
const queuedWrite = (clientId) => ({
  clientId, kind: 'crossing', payload: { operatorId: clientId.includes(':') ? clientId.split(':')[0] : 'timer' },
});

// The fake outbox holds two queued writes; send() stands in for the server.
function harness({ send = async () => {}, pendingError } = {}) {
  const auth = { listener: null, unsubscribed: false };
  auth.onAuthStateChange = (listener) => {
    auth.listener = listener;
    return { data: { subscription: { unsubscribe: () => { auth.unsubscribed = true; } } } };
  };
  const connection = new EventTarget();
  connection.navigator = { onLine: true };
  const queue = ['first', 'second'];
  const outbox = {
    async pending() {
      if (pendingError) throw pendingError;
      return queue.map(queuedWrite);
    },
    async removeAcknowledged(clientId) { queue.splice(queue.indexOf(clientId), 1); },
  };
  const sent = [];
  const statuses = [];
  const timing = startSignedInTimingSync({
    auth, outbox, connection,
    send: (write) => { sent.push(write.clientId); return send(write); },
    onStatus: (status) => statuses.push(status),
  });
  return { auth, connection, queue, sent, statuses, timing };
}

test('holds queued writes until a timer signs in, then sends them', async () => {
  const { auth, queue, sent, statuses, timing } = harness();
  auth.listener('INITIAL_SESSION', null);
  assert.deepEqual(await timing.flush(), { status: 'signed-out' });
  assert.deepEqual(sent, []);

  auth.listener('SIGNED_IN', session);
  await settle();
  assert.deepEqual(sent, ['first', 'second']);
  assert.deepEqual(queue, []);
  assert.deepEqual(statuses.at(-1), { status: 'complete', acknowledged: 2 });
});

test('waits while offline and sends when the connection returns', async () => {
  const { auth, connection, sent, timing } = harness();
  connection.navigator.onLine = false;
  auth.listener('INITIAL_SESSION', session);
  assert.deepEqual(await timing.flush(), { status: 'offline' });
  assert.deepEqual(sent, []);

  connection.navigator.onLine = true;
  connection.dispatchEvent(new Event('online'));
  await settle();
  assert.deepEqual(sent, ['first', 'second']);
});

test('reports a failed attempt and keeps listening', async () => {
  const pendingError = new Error('outbox unavailable');
  const { auth, statuses, timing } = harness({ pendingError });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  assert.deepEqual(statuses.at(-1), { status: 'failed', error: pendingError });
  assert.deepEqual(await timing.flush(), { status: 'failed', error: pendingError });
});

test('stop removes the auth and connection listeners and refuses later sends', async () => {
  const { auth, connection, sent, timing } = harness();
  connection.navigator.onLine = false;
  auth.listener('INITIAL_SESSION', session);
  await settle();
  timing.stop();
  connection.navigator.onLine = true;
  connection.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(auth.unsubscribed, true);
  assert.deepEqual(await timing.flush(), { status: 'stopped' });
  assert.deepEqual(sent, []);
});

// Holds each send until release() resolves the oldest one.
function heldSends() {
  const releases = [];
  return {
    send: () => new Promise((resolve) => releases.push(resolve)),
    async releaseAll() {
      while (releases.length) {
        releases.shift()();
        await settle();
      }
    },
  };
}

test('an account switch sends only the new account\'s writes and keeps the rest queued', async () => {
  const held = heldSends();
  let account = 'timer';
  const bySession = [];
  const { auth, queue, statuses, timing } = harness({
    send: (write) => { bySession.push([account, write.clientId]); return held.send(); },
  });
  queue.push('next-timer:third');
  auth.listener('INITIAL_SESSION', session);
  await settle();
  account = 'next-timer';
  auth.listener('SIGNED_IN', { user: { id: account } });
  await held.releaseAll();
  assert.deepEqual(bySession, [['timer', 'first'], ['next-timer', 'next-timer:third']]);
  assert.deepEqual(queue, ['second']);
  assert.deepEqual(statuses, [{ status: 'complete', acknowledged: 1 }]);

  account = 'timer';
  auth.listener('SIGNED_IN', session);
  await settle();
  await held.releaseAll();
  assert.deepEqual(queue, []);
  assert.deepEqual(await timing.flush(), { status: 'complete', acknowledged: 0 });
});

test('a manual flush interrupted by an account switch reports the account change', async () => {
  const held = heldSends();
  const { auth, connection, timing } = harness({ send: held.send });
  connection.navigator.onLine = false;
  auth.listener('INITIAL_SESSION', session);
  await settle();
  connection.navigator.onLine = true;
  const running = timing.flush();
  await settle();
  auth.listener('SIGNED_IN', { user: { id: 'next-timer' } });
  await held.releaseAll();
  assert.deepEqual(await running, { status: 'account-changed' });
});

test('a token refresh for the same account does not interrupt the running flush', async () => {
  const held = heldSends();
  const { auth, queue, sent } = harness({ send: held.send });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  auth.listener('TOKEN_REFRESHED', session);
  await held.releaseAll();
  assert.deepEqual(sent, ['first', 'second']);
  assert.deepEqual(queue, []);
});

test('going offline mid-flush holds the next write until the connection returns', async () => {
  const held = heldSends();
  const { auth, connection, queue, sent, statuses } = harness({ send: held.send });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  connection.navigator.onLine = false;
  await held.releaseAll();
  assert.deepEqual(sent, ['first']);
  assert.deepEqual(queue, ['second']);
  assert.deepEqual(statuses.at(-1), { status: 'offline' });

  connection.navigator.onLine = true;
  connection.dispatchEvent(new Event('online'));
  await settle();
  await held.releaseAll();
  assert.deepEqual(sent, ['first', 'second']);
  assert.deepEqual(queue, []);
});

test('a send that finishes after sign-out does not report over the signed-out status', async () => {
  let release;
  const { auth, queue, sent, statuses } = harness({
    send: () => new Promise((resolve) => { release = resolve; }),
  });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  auth.listener('SIGNED_OUT', null);
  release();
  await settle();
  assert.deepEqual(sent, ['first']);
  assert.deepEqual(queue, ['second']);
  assert.deepEqual(statuses, [{ status: 'signed-out' }]);
});

test('a throwing status listener does not stop later flushes', async () => {
  const auth = { onAuthStateChange: (listener) => { auth.listener = listener; return { data: { subscription: { unsubscribe() {} } } }; } };
  const connection = new EventTarget();
  connection.navigator = { onLine: true };
  const queue = ['first'];
  const outbox = {
    async pending() { return queue.map(queuedWrite); },
    async removeAcknowledged(clientId) { queue.splice(queue.indexOf(clientId), 1); },
  };
  let throwOnce = true;
  const timing = startSignedInTimingSync({
    auth, outbox, connection, send: async () => {},
    onStatus: () => { if (throwOnce) { throwOnce = false; throw new Error('listener failed'); } },
  });
  auth.listener('INITIAL_SESSION', null);
  await settle();
  auth.listener('SIGNED_IN', session);
  await settle();
  assert.deepEqual(queue, []);
  await assert.doesNotReject(timing.flush());
});

test('a flush queued by one account reports the change instead of sending the next account\'s writes', async () => {
  const held = heldSends();
  const { auth, queue, sent, timing } = harness({ send: held.send });
  queue.push('next-timer:third');
  auth.listener('INITIAL_SESSION', session);
  await settle();
  const queuedByTimer = timing.flush();
  auth.listener('SIGNED_IN', { user: { id: 'next-timer' } });
  await held.releaseAll();
  assert.deepEqual(await queuedByTimer, { status: 'account-changed' });
  assert.deepEqual(sent, ['first', 'next-timer:third']);
});

test('a flush whose last send outlives the session reports the change, not completion', async () => {
  const held = heldSends();
  const { auth, connection, queue, timing } = harness({ send: held.send });
  queue.splice(1);
  connection.navigator.onLine = false;
  auth.listener('INITIAL_SESSION', session);
  await settle();
  connection.navigator.onLine = true;
  const running = timing.flush();
  await settle();
  auth.listener('SIGNED_OUT', null);
  await held.releaseAll();
  assert.deepEqual(await running, { status: 'signed-out' });

  const stoppedRun = harness({ send: held.send });
  stoppedRun.queue.splice(1);
  stoppedRun.auth.listener('INITIAL_SESSION', session);
  const stopping = stoppedRun.timing.flush();
  await settle();
  stoppedRun.timing.stop();
  await held.releaseAll();
  assert.deepEqual(await stopping, { status: 'stopped' });
});

test('signing out and back in as the same timer ends the running flush', async () => {
  const held = heldSends();
  const { auth, connection, sent, timing } = harness({ send: held.send });
  connection.navigator.onLine = false;
  auth.listener('INITIAL_SESSION', session);
  await settle();
  connection.navigator.onLine = true;
  const running = timing.flush();
  await settle();
  auth.listener('SIGNED_OUT', null);
  auth.listener('SIGNED_IN', session);
  await held.releaseAll();
  assert.deepEqual(await running, { status: 'account-changed' });
  // The new session's own flush sends the remaining write once.
  assert.deepEqual(sent.filter((id) => id === 'second'), ['second']);
});

test('a sign-out is reported at once, and a send that never answers times out and stays queued', async () => {
  const auth = { onAuthStateChange: (listener) => { auth.listener = listener; return { data: { subscription: { unsubscribe() {} } } }; } };
  const connection = new EventTarget();
  connection.navigator = { onLine: true };
  const queue = ['first'];
  const outbox = {
    async pending() { return queue.map(queuedWrite); },
    async removeAcknowledged(clientId) { queue.splice(queue.indexOf(clientId), 1); },
  };
  const statuses = [];
  startSignedInTimingSync({
    auth, outbox, connection, sendTimeoutMs: 20,
    send: () => new Promise(() => {}),
    onStatus: (status) => statuses.push(status),
  });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(statuses.at(-1).status, 'blocked');
  assert.equal(statuses.at(-1).error.message, 'Timing write timed out');
  assert.deepEqual(queue, ['first']);

  auth.listener('SIGNED_IN', session);
  await settle();
  auth.listener('SIGNED_OUT', null);
  assert.deepEqual(statuses.at(-1), { status: 'signed-out' });
});

test('a send that throws synchronously is reported and leaves no pending timeout', async () => {
  const error = new Error('bad write');
  const { auth, queue, statuses } = harness({ send: () => { throw error; } });
  auth.listener('INITIAL_SESSION', session);
  await settle();
  assert.deepEqual(statuses.at(-1), { status: 'blocked', acknowledged: 0, clientId: 'first', error });
  assert.deepEqual(queue, ['first', 'second']);
});
