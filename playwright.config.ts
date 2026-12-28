import { defineConfig, devices } from '@playwright/test';
import { BROWSER_ARGS } from './e2e/support/test.ts';

// Browser tests of the app without a server: `npm run test:e2e`. They run the production build, with its
// Content-Security-Policy and service worker. Sign-in and sync need Docker and have their own run (playwright.sync.config.ts).

const PORT = 4180;

export default defineConfig({
  testDir: './e2e/app',
  outputDir: './e2e/.results/app',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0, // a test that only passes the second time hides a real problem
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never', outputFolder: './e2e/.report/app' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${PORT}/`,
    launchOptions: { args: BROWSER_ARGS },
    locale: 'en-US',
    timezoneId: 'Europe/Berlin',
    actionTimeout: 7_000,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npx vite build --outDir e2e/.dist/plain --emptyOutDir && npx vite preview --outDir e2e/.dist/plain --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    // Never use a server that happens to be running: it could be an older build. E2E_REUSE=1 allows it while writing tests.
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 120_000,
    // Empty values win over a developer's .env.local, so the build never carries their own server
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_GITHUB_LOGIN: '', VITE_SYNC_PLAN_REQUIRED: '', VITE_BUG_REPORT_URL: '', VITE_TURNSTILE_SITE_KEY: '' },
  },
});
