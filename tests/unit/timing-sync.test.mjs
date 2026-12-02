import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/client/outbox/sync.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { createTimingSync } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

function fixtureOutbox(clientIds) {
  let writes = clientIds.map((clientId) => ({ clientId }));
  return {
    async pending() {
      return [...writes];
    },
    async removeAcknowledged(clientId) {
      writes = writes.filter((entry) => entry.clientId !== clientId);
    },
  };
}

test('overlapping flush requests share one attempt and wait for acknowledgment', async () => {
  const outbox = fixtureOutbox(['crossing', 'correction']);
  let acknowledge;
  const firstReceipt = new Promise((resolve) => { acknowledge = resolve; });
  const attempts = [];
  const timingSync = createTimingSync(outbox, async ({ clientId }) => {
    attempts.push(clientId);
    if (clientId === 'crossing') await firstReceipt;
  });

  const flush = timingSync.flush();
  assert.equal(timingSync.flush(), flush);
  await Promise.resolve();
  assert.deepEqual(attempts, ['crossing']);
  assert.deepEqual((await outbox.pending()).map(({ clientId }) => clientId), ['crossing', 'correction']);

  acknowledge();
  assert.deepEqual(await flush, { status: 'complete', acknowledged: 2 });
  assert.deepEqual(attempts, ['crossing', 'correction']);
  assert.deepEqual(await outbox.pending(), []);
});

test('a lost receipt leaves the original write and later corrections queued for a retry', async () => {
  const outbox = fixtureOutbox(['crossing', 'correction', 'end-report']);
  const serverRows = new Set();
  const attempts = [];
  const lostReceipt = Error('Connection closed before receipt');
  let firstRequest = true;
  const timingSync = createTimingSync(outbox, async ({ clientId }) => {
    attempts.push(clientId);
    serverRows.add(clientId);
    if (firstRequest) {
      firstRequest = false;
      throw lostReceipt;
    }
  });

  assert.deepEqual(await timingSync.flush(), {
    status: 'blocked', acknowledged: 0, clientId: 'crossing', error: lostReceipt,
  });
  assert.deepEqual(attempts, ['crossing']);
  assert.equal((await outbox.pending()).length, 3);

  assert.deepEqual(await timingSync.flush(), { status: 'complete', acknowledged: 3 });
  assert.deepEqual(attempts, ['crossing', 'crossing', 'correction', 'end-report']);
  assert.equal(serverRows.size, 3);
  assert.deepEqual(await outbox.pending(), []);
});

test('failed local acknowledgment removal keeps the write retryable', async () => {
  const outbox = fixtureOutbox(['crossing', 'correction']);
  const storageError = new Error('Storage transaction aborted');
  let failRemoval = true;
  const attempts = [];
  const timingSync = createTimingSync({
    ...outbox,
    async removeAcknowledged(clientId) {
      if (failRemoval) {
        failRemoval = false;
        throw storageError;
      }
      await outbox.removeAcknowledged(clientId);
    },
  }, async ({ clientId }) => {
    attempts.push(clientId);
  });

  assert.deepEqual(await timingSync.flush(), {
    status: 'blocked', acknowledged: 0, clientId: 'crossing', error: storageError,
  });
  assert.deepEqual((await outbox.pending()).map(({ clientId }) => clientId), ['crossing', 'correction']);
  assert.deepEqual(await timingSync.flush(), { status: 'complete', acknowledged: 2 });
  assert.deepEqual(attempts, ['crossing', 'crossing', 'correction']);
});
