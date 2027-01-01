import { join } from 'node:path'

import type { Page } from 'playwright-core'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../../sentry/helpers/app.ts'

/** The fixture `notice` built for production, and its server. */
export async function startPortal(
  env: Record<string, string> = {},
): Promise<{ origin: string; stop: () => Promise<void> }> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, '../fixtures/notice'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'tailwindcss'],
  })
  await buildFixture(dir, env)
  const server = spawnServer(dir, {})
  return {
    origin: await listeningUrl(server),
    async stop() {
      server.kill()
      await server.exited
      await removeFixture(dir)
    },
  }
}

/** A new build is on all pods, and the tab has just been looked at again. */
export async function release(page: Page, build = 'next'): Promise<void> {
  const headers = { 'x-app-build-id': build }
  await page.route('**/builds/latest.json*', (route) => route.fulfill({ json: { id: build, timestamp: 1 } }))
  await page.route('**', (route) =>
    route.request().method() === 'HEAD' ? route.fulfill({ headers }) : route.fallback(),
  )
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}
