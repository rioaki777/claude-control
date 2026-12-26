import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test/e2e',
  globalSetup: './test/e2e/build.ts',
  fullyParallel: true,
  workers: process.env.CI ? 3 : 6,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  use: { channel: process.env.CI ? undefined : 'chrome', viewport: { width: 1180, height: 780 }, locale: 'ja-JP' },
});
