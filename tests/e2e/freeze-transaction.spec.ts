// @covers src/server/freeze-database.ts
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

let containerId = '';
let databaseUrl = '';

function docker(args: string[], input?: string, env?: NodeJS.ProcessEnv): CommandResult {
  const result = spawnSync('docker', args, { input, encoding: 'utf8', env });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? result.error.message : ''}`,
  };
}

function waitUntilReady() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const ready = docker(['exec', containerId, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '--quiet']);
    if (ready.status === 0) return;
    spawnSync('sleep', ['1']);
  }
  const logs = docker(['logs', '--tail', '30', containerId]);
  throw new Error(`Postgres did not become ready.\n${logs.stderr}\n${logs.stdout}`);
}

function runScenario(scenario: string, connectionString?: string) {
  const env = { ...process.env };
  delete env.FORCE_COLOR;
  delete env.NO_COLOR;
  if (connectionString) env.RACE_FREEZE_DATABASE_URL = connectionString;
  else delete env.RACE_FREEZE_DATABASE_URL;

  const result = spawnSync(
    process.execPath,
    [
      '--conditions=react-server',
      '--experimental-strip-types',
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      'tests/e2e/freeze-transaction-driver.mjs',
      scenario,
    ],
    { encoding: 'utf8', env },
  );
  const stderr = `${result.stderr ?? ''}${result.error ? result.error.message : ''}`;
  expect(result.status, stderr || result.stdout).toBe(0);
  return JSON.parse(result.stdout ?? '') as Record<string, unknown>;
}

test('the freeze database client stays on the server and refuses an unconfigured database @smoke', () => {
  const source = readFileSync('src/server/freeze-database.ts', 'utf8');
  expect(source.startsWith("import 'server-only';\n")).toBe(true);
  expect(source).toContain('RACE_FREEZE_DATABASE_URL');
  expect(source).not.toContain('NEXT_PUBLIC_');

  const missing = runScenario('missing-database');
  expect(missing.message).toBe('The freeze database is not configured');
});

test.describe('freeze transaction', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  test.beforeAll(() => {
    const password = randomBytes(24).toString('hex');
    const started = docker(
      [
        'run', '--detach', '--rm',
        '--publish', '127.0.0.1::5432',
        '--env', 'POSTGRES_PASSWORD',
        'postgres:17-alpine',
      ],
      undefined,
      { ...process.env, POSTGRES_PASSWORD: password },
    );
    expect(started.status, started.stderr).toBe(0);
    containerId = started.stdout.trim();
    waitUntilReady();

    const listed = docker(['port', containerId, '5432/tcp']);
    expect(listed.status, listed.stderr).toBe(0);
    const published = listed.stdout.trim().split('\n')[0] ?? '';
    const port = published.slice(published.lastIndexOf(':') + 1);
    databaseUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres?sslmode=disable`;
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('a freeze runs at serializable isolation and commits its write @smoke', () => {
    const observed = runScenario('isolation-and-commit', databaseUrl);
    expect(observed.isolation).toBe('serializable');
    expect(observed.statementTimeout).toBe('10s');
    expect(observed.idleTimeout).toBe('10s');
    expect(observed.visibleName).toBe('Ada');
  });

  test('a roster edit that commits during a freeze does not change the rows the freeze already read @smoke', () => {
    const observed = runScenario('concurrent-roster-edit', databaseUrl);
    expect(observed.readBefore).toBe('Ada');
    expect(observed.readDuring).toBe('Ada');
    expect(observed.committedName).toBe('Bea');
  });

  test('a failed freeze rolls back its write and leaves the connection usable @smoke', () => {
    const observed = runScenario('failed-write', databaseUrl);
    expect(observed.message).toBe('freeze failed');
    expect(observed.rolledBack).toBe(true);
    expect(observed.next).toBe('Eden');
    expect(observed.visibleNext).toBe('Eden');
  });

  test('a freeze that loses its connection discards that connection and the next freeze commits', () => {
    const observed = runScenario('dropped-connection', databaseUrl);
    expect(observed.message).toBe('connection dropped');
    expect(observed.rolledBack).toBe(true);
    expect(observed.next).toBe('Fia');
    expect(observed.visibleNext).toBe('Fia');
  });

  test('a freeze connection lost between queries is replaced and is not reported as an idle close @smoke', () => {
    const observed = runScenario('dropped-connection', databaseUrl);
    expect(observed.message).toBe('connection dropped');
    expect(observed.rolledBack).toBe(true);
    expect(observed.replacedConnection).toBe(true);
    expect(observed.reportedAsIdleClose).toBe(false);
    expect(observed.next).toBe('Fia');
  });

  test('a reused freeze connection does not collect extra error listeners', () => {
    const observed = runScenario('reused-connection-listeners', databaseUrl);
    expect(observed.reused).toBe(true);
    expect(observed.listenersFirst).toBeGreaterThan(0);
    expect(observed.listenersSecond).toBe(observed.listenersFirst);
    expect(observed.listenersThird).toBe(observed.listenersFirst);
  });

  test('an idle freeze connection that closes is reported and the next freeze commits', () => {
    const observed = runScenario('idle-connection-closed', databaseUrl);
    expect(observed.logged).toBe(true);
    expect(observed.replacedConnection).toBe(true);
    expect(observed.next).toBe('Gia');
    expect(observed.visibleNext).toBe('Gia');
  });

  test('a freeze statement that exceeds the timeout rolls back and the next freeze commits', () => {
    const observed = runScenario('statement-timeout', databaseUrl);
    expect(observed.code).toBe('57014');
    expect(observed.rolledBack).toBe(true);
    expect(observed.next).toBe('Nia');
    expect(observed.visibleNext).toBe('Nia');
  });
});
