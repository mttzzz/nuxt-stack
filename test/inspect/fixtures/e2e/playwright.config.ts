import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  workers: 2,
  timeout: 20_000,
  reporter: [['json', { outputFile: 'report.json' }]],
  use: { ...devices['Desktop Chrome'], baseURL: process.env.STAND_URL },
})
