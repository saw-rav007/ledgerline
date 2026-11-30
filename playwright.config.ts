import { defineConfig } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: baseURL ?? 'http://localhost:3102', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  ...(baseURL === undefined && {
    webServer: {
      command:
        `node -e "require('node:fs').rmSync('.data/e2e',{recursive:true,force:true})" && ` +
        'npm run build && npm run start',
      port: 3102,
      reuseExistingServer: false,
      timeout: 240000,
      env: { PGLITE_DIR: '.data/e2e' },
    },
  }),
  workers: 1,
  retries: 0,
  timeout: 60_000,
});
