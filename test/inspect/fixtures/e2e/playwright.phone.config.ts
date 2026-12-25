import { defineConfig, devices } from '@playwright/test'

/* A run of its own: the whole-run cases of the other tests do not count these pages. */
export default defineConfig({
  testDir: './phone',
  testMatch: '**/*.e2e.ts',
  workers: 2,
  timeout: 20_000,
  reporter: [['json', { outputFile: 'report.json' }]],
  use: { ...devices['Desktop Chrome'], baseURL: process.env.STAND_URL },
})
