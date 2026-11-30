import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: 'http://localhost:3102' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'npm run build && npm run start',
    port: 3102,
    reuseExistingServer: false,
    timeout: 240000,
    env: { PGLITE_DIR: '.data/e2e' },
  },
  workers: 1,
});
