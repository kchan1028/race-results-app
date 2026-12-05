// @covers playwright.timing-rehearsal.config.ts
// @covers playwright.offline.config.ts
// @covers tests/rehearsal/timing-service.cjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const playwrightCli = path.join(process.cwd(), 'node_modules/@playwright/test/cli.js');

function listedTests(config: string): string {
  const listed = spawnSync(process.execPath, [playwrightCli, 'test', '--config', config, '--list'], { encoding: 'utf8' });
  expect(listed.status, listed.stderr).toBe(0);
  return listed.stdout;
}

test('rehearsal configs run one scenario each @smoke', () => {
  const production = listedTests('playwright.timing-rehearsal.config.ts');
  const offline = listedTests('playwright.offline.config.ts');

  expect(production).toContain('production-timing.spec.ts');
  expect(production).not.toContain('timing-offline-reload.spec.ts');
  expect(production).toContain('Total: 1 test in 1 file');
  expect(offline).toContain('timing-offline-reload.spec.ts');
  expect(offline).not.toContain('production-timing.spec.ts');
  expect(offline).toContain('Total: 1 test in 1 file');
});

test('the timing service refuses a database that is not on loopback @smoke', () => {
  const refused = spawnSync(process.execPath, ['tests/rehearsal/timing-service.cjs'], {
    encoding: 'utf8',
    env: { ...process.env, RACE_TEST_POSTGRES_URL: 'postgresql://postgres:fixture@example.invalid:5432/postgres' },
  });
  expect(refused.status).not.toBe(0);
  expect(refused.stderr).toContain('127.0.0.1');
  expect(refused.stderr).not.toContain('fixture@');
});
