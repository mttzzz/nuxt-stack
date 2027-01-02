import { join } from 'node:path'

import type { Browser, BrowserContextOptions, Page } from 'playwright-core'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../../sentry/helpers/app.ts'

export const KEY = 'nuxt-stack:kept'

/** The fixture built for production, and its server. */
export async function startPortal(
  env: Record<string, string> = {},
): Promise<{ origin: string; stop: () => Promise<void> }> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, '../fixtures/app'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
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

/** A tab where the person is signed in. */
export async function openTab(
  browser: Browser,
  url: string,
  { who = 'anna', ...options }: BrowserContextOptions & { who?: string } = {},
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1000, height: 800 },
    reducedMotion: 'reduce',
    ...options,
  })
  await context.addInitScript((name) => {
    if (localStorage.getItem('who') === null) localStorage.setItem('who', name)
  }, who)
  const page = await context.newPage()
  await page.goto(url)
  await settled(page)
  return page
}

/** The records have come, and what is filled back is. */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(350)
}

export async function reload(page: Page): Promise<void> {
  /* The code that keeps comes with the first act, and a person is slower than a test. */
  await page.waitForTimeout(150)
  await page.reload()
  await settled(page)
}

/** What lies in the storage while there is no page: it is read as the next one starts. */
export async function keptOver(page: Page): Promise<string> {
  await page.context().addInitScript((key) => {
    Reflect.set(globalThis, 'found', sessionStorage.getItem(key) ?? '')
  }, KEY)
  await reload(page)
  return page.evaluate(() => String(Reflect.get(globalThis, 'found')))
}
