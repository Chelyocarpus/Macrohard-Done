import { defineConfig } from '@playwright/test';
import app from './playwright.config.ts';

// Browser tests of sign-in, sync and the plan check against a real Supabase in Docker. e2e/run-sync.mjs prepares everything
// they need and then runs this: `npm run test:e2e:sync`.
if (!process.env.E2E_SUPABASE_URL) throw new Error('Start these tests with: npm run test:e2e:sync');

const project = process.env.E2E_PROJECT ?? 'sync';

export default defineConfig({
  ...app,
  testDir: './e2e',
  outputDir: `./e2e/.results/${project}`,
  timeout: 45_000,
  // Uploads wait 3 seconds after the last change
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never', outputFolder: `./e2e/.report/${project}` }]] : [['list']],
  webServer: undefined,
  projects: [
    { name: 'sync', testDir: './e2e/sync', use: { baseURL: 'http://localhost:4181/' } },
    { name: 'plan', testDir: './e2e/plan', use: { baseURL: 'http://localhost:4182/' } },
    { name: 'free-month', testDir: './e2e/free-month', use: { baseURL: 'http://localhost:4182/' } },
  ],
});
