// @covers .github/workflows/**
// @covers scripts/test-race-schema.sh
import { accessSync, constants, readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

type WorkflowStep = {
  name: string;
  condition: string;
  run: string;
  continueOnError: boolean;
};

const APP_PRESENT = "steps.app.outputs.present == 'true'";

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
