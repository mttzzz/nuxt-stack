import { join } from 'node:path'

import type { Browser, Page } from 'playwright-core'

import { type Reply, startFaultServer } from './fault-server.ts'

/** Сервер со страницей, на которой собран `browser-kit.ts`. */
export async function startKitServer(pages: Record<string, Reply> = {}) {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, 'browser-kit.ts')],
    target: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!built.success) throw new AggregateError(built.logs, 'вход страницы не собрался')
  return startFaultServer({
    ...pages,
    '/': {
      type: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><script type="module" src="/kit.js"></script>',
    },
    '/kit.js': { type: 'text/javascript', body: await built.outputs[0]!.text() },
  })
}

/** Страница без того, чего нет в iOS 16.4 (а `randomUUID` — и на `http`): код пакета обязан работать и так. */
export async function openKit(browser: Browser, url: string): Promise<Page> {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    const missing: [object, string][] = [
      [Promise, 'withResolvers'],
      [AbortSignal, 'any'],
      [Object, 'groupBy'],
      [Map, 'groupBy'],
      [Array.prototype, 'toSorted'],
      [Array.prototype, 'toReversed'],
      [Array.prototype, 'toSpliced'],
      [Crypto.prototype, 'randomUUID'],
    ]
    for (const [owner, name] of missing) Reflect.deleteProperty(owner, name)
  })
  await page.goto(url)
  await page.waitForFunction('"kit" in window')
  return page
}
