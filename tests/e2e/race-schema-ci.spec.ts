// @covers .github/workflows/**
// @covers playwright.config.ts
// @covers scripts/test-race-schema.sh
// @covers scripts/rehearse-timing.sh
import { accessSync, constants, readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

type WorkflowStep = {
  name: string;
  condition: string;
  run: string;
  continueOnError: boolean;
};

const APP_PRESENT = "steps.app.outputs.present == 'true'";

function configuredProjectNames(source: string): string[] {
  const projectsAt = source.indexOf('projects:');
  const webServerAt = source.indexOf('webServer:');
  if (projectsAt === -1) return [];
  const block = source.slice(projectsAt, webServerAt > projectsAt ? webServerAt : undefined);
  return [...block.matchAll(/name:\s*'([^']+)'/g)].map((match) => match[1]);
}

function workflowSteps(source: string): WorkflowStep[] {
  const steps: WorkflowStep[] = [];
  let current: WorkflowStep | null = null;

  const assign = (step: WorkflowStep, field: string) => {
    const separator = field.indexOf(':');
    if (separator === -1) return;
    const key = field.slice(0, separator).trim();
    const value = field.slice(separator + 1).trim();
    if (key === 'name') step.name = value;
    if (key === 'if') step.condition = value;
    if (key === 'run') step.run = value;
    if (key === 'continue-on-error') step.continueOnError = value === 'true';
  };

  for (const line of source.split('\n')) {
    const stepStart = line.match(/^ {6}- (.*)$/);
    if (stepStart) {
      if (current) steps.push(current);
      current = { name: '', condition: '', run: '', continueOnError: false };
      assign(current, stepStart[1]);
      continue;
    }
    const field = line.match(/^ {8}(\S.*)$/);
    if (current && field) assign(current, field[1]);
  }
  if (current) steps.push(current);
  return steps;
}

test('CI installs the configured Chromium browser before Playwright @smoke', () => {
  const projects = configuredProjectNames(readFileSync('playwright.config.ts', 'utf8'));
  expect(projects).toEqual(['chromium']);

  const steps = workflowSteps(readFileSync('.github/workflows/playwright.yml', 'utf8'));
  const installSteps = steps.filter((step) => step.run.includes('playwright install'));
  expect(installSteps).toHaveLength(1);

  const install = installSteps[0];
  expect(install.run).toBe(`npx playwright install --with-deps ${projects[0]}`);
  expect(install.condition).toBe(APP_PRESENT);
  expect(install.continueOnError).toBe(false);

  const installAt = steps.indexOf(install);
  const dependenciesAt = steps.findIndex((step) => step.run === 'npm ci');
  const browserAt = steps.findIndex((step) => step.run.startsWith('npx playwright test'));
  expect(dependenciesAt).toBeGreaterThan(-1);
  expect(installAt).toBeGreaterThan(dependenciesAt);
  expect(browserAt).toBeGreaterThan(installAt);
});

test('required CI verifies race schema migrations before browser tests @smoke', () => {
  const steps = workflowSteps(readFileSync('.github/workflows/playwright.yml', 'utf8'));
  const schemaSteps = steps.filter((step) => step.run === 'scripts/test-race-schema.sh');
  expect(schemaSteps).toHaveLength(1);

  const schema = schemaSteps[0];
  expect(schema.name).toBe('Verify database migrations');
  expect(schema.condition).toBe(APP_PRESENT);
  expect(schema.continueOnError).toBe(false);

  const schemaAt = steps.indexOf(schema);
  const fixtureCheckAt = steps.findIndex((step) => step.run === 'npm test');
  const browserAt = steps.findIndex((step) => step.run.startsWith('npx playwright test'));
  expect(fixtureCheckAt).toBeGreaterThan(-1);
  expect(browserAt).toBeGreaterThan(schemaAt);
  expect(schemaAt).toBeGreaterThan(fixtureCheckAt);

  const scriptPath = 'scripts/test-race-schema.sh';
  accessSync(scriptPath, constants.X_OK);
  const script = readFileSync(scriptPath, 'utf8');
  expect(script).toContain('set -euo pipefail');
  expect(script).toContain('postgres:17-alpine');
  expect(script).toContain('--network none');
  expect(script).toContain('ON_ERROR_STOP=1');
  expect(script).toContain('for migration in supabase/migrations/*.sql; do');
  expect(script).toContain('for test in supabase/tests/*.sql; do');
});

test('CI runs the production timing rehearsal after browser tests and keeps its evidence @smoke', () => {
  const source = readFileSync('.github/workflows/playwright.yml', 'utf8');
  const steps = workflowSteps(source);
  const rehearsalSteps = steps.filter((step) => step.run === 'scripts/rehearse-timing.sh');
  expect(rehearsalSteps).toHaveLength(1);

  const rehearsal = rehearsalSteps[0];
  expect(rehearsal.name).toBe('Rehearse production timing');
  expect(rehearsal.condition).toBe(APP_PRESENT);
  expect(rehearsal.continueOnError).toBe(false);

  const rehearsalAt = steps.indexOf(rehearsal);
  const browserAt = steps.findIndex((step) => step.run.startsWith('npx playwright test'));
  expect(browserAt).toBeGreaterThan(-1);
  expect(rehearsalAt).toBeGreaterThan(browserAt);
  expect(steps.slice(rehearsalAt + 1).filter((step) => step.run !== '')).toEqual([]);

  const uploadSteps = steps.filter((step) => step.condition.includes('failure()'));
  expect(uploadSteps).toHaveLength(1);
  const upload = uploadSteps[0];
  expect(upload.condition).toBe(`failure() && ${APP_PRESENT}`);
  expect(steps.indexOf(upload)).toBeGreaterThan(rehearsalAt);

  const uploadAt = source.indexOf('uses: actions/upload-artifact@v4');
  expect(uploadAt).toBeGreaterThan(-1);
  const uploadBlock = source.slice(uploadAt);
  expect(uploadBlock).toContain('name: playwright-report');
  expect(uploadBlock).toContain('playwright-report/');
  expect(uploadBlock).toContain('rehearsal-results/');
  expect(uploadBlock).toContain('retention-days: 7');

  const scriptPath = 'scripts/rehearse-timing.sh';
  accessSync(scriptPath, constants.X_OK);
  const script = readFileSync(scriptPath, 'utf8');
  expect(script).toContain('set -euo pipefail');
  expect(script).toContain('--publish 127.0.0.1::5432');
  expect(script).toContain('playwright.timing-rehearsal.config.ts');
  expect(script).toContain('rehearsal-results/');
});
