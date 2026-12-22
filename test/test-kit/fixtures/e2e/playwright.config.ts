import { defineConfig } from '@playwright/test'

/* Один воркер и общий стенд — тоже законный режим. */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  timeout: 20_000,
  reporter: [['json', { outputFile: 'report.json' }]],
  use: { baseURL: process.env.STAND_URL },
})
