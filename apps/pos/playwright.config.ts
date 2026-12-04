import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:3003',
    viewport: { width: 1024, height: 768 },
  },
  webServer: {
    command: 'pnpm exec vite --host 127.0.0.1 --port 3003',
    url: 'http://127.0.0.1:3003',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
