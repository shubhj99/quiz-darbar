import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 90000,
  reporter: 'list',
  globalSetup: './tests/rehearsal-setup.mjs',
  use: {
    ...(process.env.QUIZ_TEST_BROWSER ? { channel: process.env.QUIZ_TEST_BROWSER } : {}),
    trace: 'retain-on-failure',
  },
})
