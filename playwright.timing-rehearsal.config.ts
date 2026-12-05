import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/rehearsal',
  testMatch: 'production-timing.spec.ts',
  use: { baseURL: 'http://127.0.0.1:3154', browserName: 'chromium', trace: 'on' },
});
