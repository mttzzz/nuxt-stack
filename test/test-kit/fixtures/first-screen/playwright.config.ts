import { defineConfig } from '@playwright/test'

/* A test stand is a Playwright project: a healthy one, one without interception of foreign addresses, one per breakage, and WebKit. */
const stands: Record<string, string> = JSON.parse(process.env.STANDS ?? '{}')

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 2,
  reporter: [['json', { outputFile: 'report.json' }]],
  use: { trace: 'retain-on-failure' },
  projects: Object.entries(stands).map(([name, address]) => {
    const isPlain = name === 'без перехвата'
    return {
      name,
      testMatch: isPlain ? '**/plain.e2e.ts' : '**/first-screen.e2e.ts',
      use: {
        ...(isPlain ? { host: address } : { baseURL: address }),
        browserName: name === 'webkit' ? 'webkit' : 'chromium',
      },
    }
  }),
})
