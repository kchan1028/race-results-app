// @covers scripts/test-race-schema.sh
// @covers supabase/demo/demo-seed.sql
// @covers supabase/tests/demo/demo_seed.sql
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { expect, test } from '@playwright/test';

const SCRIPT = 'scripts/test-race-schema.sh';

// Docker and the Supabase CLI are stubbed so the spec can check the script's
// contract. The type generator needs both, and CI does not install the CLI.
const STUB_SOURCE = `const fs = require('node:fs');

function main() {
  const cmd = process.argv[2];
  const args = process.argv.slice(3);
  const postgresPassword = Object.prototype.hasOwnProperty.call(process.env, 'POSTGRES_PASSWORD')
    ? process.env.POSTGRES_PASSWORD
    : null;
  fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ cmd, args, postgresPassword }) + '\\n');

  if (cmd === 'docker') {
    const sub = args[0];
    if (sub === 'run') {
      process.stdout.write('race-typegen-container\\n');
      return;
    }
    if (sub === 'exec' && args.includes('pg_isready')) return;
    if (sub === 'exec' && args.includes('psql')) {
      const chunks = [];
      process.stdin.on('data', (chunk) => chunks.push(chunk));
      process.stdin.on('end', () => {
        fs.appendFileSync(process.env.STUB_SQL, JSON.stringify({
          args,
          stdin: Buffer.concat(chunks).toString('utf8'),
        }) + '\\n');
        process.stdout.write('PSQL_STDOUT\\n');
        process.exit(0);
      });
      return;
    }
    if (sub === 'port') {
      process.stdout.write('127.0.0.1:54321\\n');
      return;
    }
    if (sub === 'stop') return;
    process.stderr.write('unexpected docker command\\n');
    process.exit(1);
  }

  if (cmd === 'supabase') {
    const workdir = args[args.indexOf('--workdir') + 1];
    if (!workdir || !fs.existsSync(workdir)) {
      process.stderr.write('missing typegen workdir\\n');
      process.exit(1);
    }
    process.stdout.write('export type Database = { public: Record<string, never> };\\n');
    return;
  }

  process.stderr.write('unexpected command\\n');
  process.exit(1);
}

main();
`;

const bootstrapSql = readFileSync('supabase/tests/fixtures/schema-bootstrap.sql', 'utf8');
const apiRoleSql = [
  'create role anon;',
  'create role authenticated;',
  'create role service_role bypassrls;',
  'alter default privileges in schema public',
  '  grant all on tables to anon, authenticated, service_role;',
  '',
].join('\n');

const PSQL_PREFIX = [
  'exec',
  '-i',
  'race-typegen-container',
  'psql',
  '-X',
  '-v',
  'ON_ERROR_STOP=1',
  '-U',
  'postgres',
];

type Invocation = {
  cmd: string;
  args: string[];
  postgresPassword: string | null;
};

type SqlCall = {
  args: string[];
  stdin: string;
};

type SchemaRun = {
  status: number | null;
  stdout: string;
  stderr: string;
  invocations: Invocation[];
  sqlCalls: SqlCall[];
};

function sqlFiles(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => join(directory, name));
}

const migrations = sqlFiles('supabase/migrations');
const seedRuns = ['supabase/seed.sql', 'supabase/seed.sql'];
const schemaTests = sqlFiles('supabase/tests');
// Loaded after supabase/tests/*.sql so those counts stay on the fixture seed. Twice checks reapply.
const demoLoads = [
  'supabase/demo/demo-seed.sql',
  'supabase/demo/demo-seed.sql',
  'supabase/tests/demo/demo_seed.sql',
];

function readJsonLines<T>(filePath: string): T[] {
  const text = readFileSync(filePath, 'utf8').trim();
  if (!text) return [];
  return text.split('\n').map((line) => JSON.parse(line) as T);
}

function runSchema(args: string[]): SchemaRun {
  const root = mkdtempSync(join(tmpdir(), 'race-schema-types-'));
  try {
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const stubJs = join(root, 'stub.js');
    const logPath = join(root, 'invocations.log');
    const sqlPath = join(root, 'sql.log');
    writeFileSync(logPath, '');
    writeFileSync(sqlPath, '');
    writeFileSync(stubJs, STUB_SOURCE);
    for (const command of ['docker', 'supabase']) {
      const wrapper = join(bin, command);
      writeFileSync(wrapper, `#!/bin/bash\nexec node ${JSON.stringify(stubJs)} ${command} "$@"\n`);
      chmodSync(wrapper, 0o755);
    }

    const result = spawnSync(SCRIPT, args, {
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
        STUB_LOG: logPath,
        STUB_SQL: sqlPath,
        LC_ALL: 'C',
        POSTGRES_PASSWORD: 'hosted-password',
        DATABASE_URL: 'postgresql://hosted.supabase.co/postgres',
        SUPABASE_ACCESS_TOKEN: 'hosted-token',
      },
    });

    return {
      status: result.status,
      stdout: result.stdout ?? '',
      stderr: `${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`,
      invocations: readJsonLines<Invocation>(logPath),
      sqlCalls: readJsonLines<SqlCall>(sqlPath),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function assertNoHostedCredentials(run: SchemaRun): void {
  const args = JSON.stringify(run.invocations.map((call) => call.args));
  expect(args).not.toContain('hosted-password');
  expect(args).not.toContain('hosted-token');
  expect(args).not.toContain('hosted.supabase.co');
  expect(run.stdout).not.toContain('hosted-password');
  expect(run.stdout).not.toContain('hosted-token');
  expect(run.stdout).not.toContain('hosted.supabase.co');
  expect(run.stderr).not.toContain('hosted-password');
  expect(run.stderr).not.toContain('hosted-token');
  expect(run.stderr).not.toContain('hosted.supabase.co');
}

function assertSchemaPrepared(sqlCalls: SqlCall[], includeTests: boolean): void {
  const transactionalFiles = includeTests ? [...migrations, ...seedRuns] : migrations;
  const expectedFiles = includeTests ? [...transactionalFiles, ...schemaTests] : transactionalFiles;
  const trailingFiles = includeTests ? demoLoads : [];
  expect(sqlCalls).toHaveLength(1 + expectedFiles.length + trailingFiles.length);
  expect(sqlCalls[0]?.args).toEqual(PSQL_PREFIX);
  expect(sqlCalls[0]?.stdin).toBe(bootstrapSql);
  expect(bootstrapSql.startsWith(apiRoleSql)).toBe(true);

  expectedFiles.forEach((file, index) => {
    const call = sqlCalls[index + 1];
    const usesTransaction = index < transactionalFiles.length;
    expect(call?.args).toEqual(
      usesTransaction ? [...PSQL_PREFIX, '--single-transaction'] : PSQL_PREFIX,
    );
    expect(call?.stdin).toBe(readFileSync(file, 'utf8'));
  });

  trailingFiles.forEach((file, index) => {
    const call = sqlCalls[1 + expectedFiles.length + index];
    const reappliesSeed = index < 2;
    expect(call?.args).toEqual(
      reappliesSeed ? [...PSQL_PREFIX, '--single-transaction', '-f', '-'] : PSQL_PREFIX,
    );
    expect(call?.stdin).toBe(readFileSync(file, 'utf8'));
  });
}

test('unexpected arguments exit with usage and do not start Postgres @smoke', () => {
  for (const args of [['--help'], ['--type'], ['--types', 'extra'], ['foo', 'bar']]) {
    const run = runSchema(args);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toBe(`Usage: ${SCRIPT} [--types]\n`);
    expect(run.invocations).toEqual([]);
    expect(run.sqlCalls).toEqual([]);
  }
});

test('type generation prints TypeScript from a loopback disposable database @smoke', () => {
  const run = runSchema(['--types']);
  const again = runSchema(['--types']);

  expect(run.status).toBe(0);
  expect(run.stdout).toBe('export type Database = { public: Record<string, never> };\n');
  expect(run.stderr).toBe('PSQL_STDOUT\n'.repeat(1 + migrations.length));
  expect(again.status).toBe(0);

  const dockerRun = run.invocations.find((call) => call.cmd === 'docker' && call.args[0] === 'run');
  const againRun = again.invocations.find((call) => call.cmd === 'docker' && call.args[0] === 'run');
  expect(dockerRun?.args).toEqual([
    'run',
    '--detach',
    '--rm',
    '--publish',
    '127.0.0.1::5432',
    '--env',
    'POSTGRES_PASSWORD',
    'postgres:17-alpine',
  ]);
  expect(dockerRun?.postgresPassword).toMatch(/^[0-9a-f]{48}$/);
  expect(againRun?.postgresPassword).toMatch(/^[0-9a-f]{48}$/);
  expect(againRun?.postgresPassword).not.toBe(dockerRun?.postgresPassword);

  const password = dockerRun?.postgresPassword ?? '';
  expect(run.stdout).not.toContain(password);
  expect(run.stderr).not.toContain(password);
  expect(run.invocations[1]?.args).toEqual([
    'exec',
    'race-typegen-container',
    'pg_isready',
    '-h',
    '127.0.0.1',
    '-U',
    'postgres',
    '--quiet',
  ]);
  assertSchemaPrepared(run.sqlCalls, false);

  const supabaseCall = run.invocations.find((call) => call.cmd === 'supabase');
  expect(supabaseCall?.args.slice(2)).toEqual([
    'gen',
    'types',
    '--lang',
    'typescript',
    '--schema',
    'public',
    '--db-url',
    `postgresql://postgres:${password}@127.0.0.1:54321/postgres?sslmode=disable`,
  ]);
  const workdir = supabaseCall?.args[1] ?? '';
  expect(supabaseCall?.args[0]).toBe('--workdir');
  expect(workdir.startsWith(tmpdir())).toBe(true);
  expect(existsSync(workdir)).toBe(false);

  expect(run.invocations.map((call) => `${call.cmd} ${call.args[0] ?? ''}`)).toEqual([
    'docker run',
    'docker exec',
    ...run.sqlCalls.map(() => 'docker exec'),
    'docker port',
    'supabase --workdir',
    'docker stop',
  ]);
  expect(run.invocations.at(-1)?.args).toEqual(['stop', 'race-typegen-container']);
  expect(run.invocations.some((call) => call.args.includes('--network'))).toBe(false);
  expect(run.invocations.some((call) => call.args.includes('POSTGRES_HOST_AUTH_METHOD=trust'))).toBe(
    false,
  );
  assertNoHostedCredentials(run);
});

test('the default schema run stays network-isolated and seeds twice before testing @smoke', () => {
  const run = runSchema([]);

  expect(run.status).toBe(0);
  expect(run.stdout).toBe(
    'PSQL_STDOUT\n'.repeat(
      1 + migrations.length + seedRuns.length + schemaTests.length + demoLoads.length,
    ),
  );
  expect(run.stderr).toBe('');

  const dockerRun = run.invocations.find((call) => call.cmd === 'docker' && call.args[0] === 'run');
  expect(dockerRun?.args).toEqual([
    'run',
    '--detach',
    '--rm',
    '--network',
    'none',
    '--env',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    'postgres:17-alpine',
  ]);
  expect(dockerRun?.postgresPassword).toBe('');
  expect(run.invocations.some((call) => call.cmd === 'supabase')).toBe(false);
  expect(run.invocations.some((call) => call.cmd === 'docker' && call.args[0] === 'port')).toBe(
    false,
  );
  expect(run.invocations.some((call) => call.args.includes('--publish'))).toBe(false);
  assertSchemaPrepared(run.sqlCalls, true);
  expect(run.invocations.at(-1)?.args).toEqual(['stop', 'race-typegen-container']);
  assertNoHostedCredentials(run);
});
