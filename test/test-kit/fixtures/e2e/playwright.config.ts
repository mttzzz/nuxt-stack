import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { defineConfig, type LaunchOptions, webkit } from '@playwright/test'

const browserName = process.env.ENGINE === 'webkit' ? 'webkit' : 'chromium'

/* Сборки WebKit под этот Playwright может не быть: тогда та, что лежит в `PLAYWRIGHT_BROWSERS_PATH`, с библиотеками из `webkit-libs`. */
function launchOptions(): LaunchOptions {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH
  if (browserName === 'chromium' || existsSync(webkit.executablePath()) || !root) return {}
  const build = readdirSync(root)
    .filter((name) => /^webkit-\d+$/u.test(name))
    .toSorted()
    .at(-1)
  if (build === undefined) return {}
  const libs = join(root, 'webkit-libs/root')
  return {
    executablePath: join(root, build, 'pw_run.sh'),
    env: {
      ...process.env,
      PW_EXTRA_LIBS: `${join(libs, 'usr/lib/x86_64-linux-gnu')}:${join(libs, 'lib/x86_64-linux-gnu')}`,
      __EGL_VENDOR_LIBRARY_DIRS: join(libs, 'usr/share/glvnd/egl_vendor.d'),
    },
  }
}

/* Один воркер и общий стенд — тоже законный режим. */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  timeout: 20_000,
  reporter: [['json', { outputFile: 'report.json' }]],
  use: { baseURL: process.env.STAND_URL, browserName, launchOptions: launchOptions() },
})
