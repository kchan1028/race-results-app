import { defineConfig } from '@playwright/test';

const port = 3158;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/rehearsal',
  testMatch: 'timing-offline-reload.spec.ts',
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: `npm run start -- --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
  },
});
