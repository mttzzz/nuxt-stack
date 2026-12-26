import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, chromium } from '@playwright/test'

import { STEPS, visit, WINDOWS } from '../../src/test/inspect/visit.ts'
import { openWindow } from '../../src/test/inspect/window.ts'
import { answerOf, apiOf, mediaOf, type MenuFixture, startMenuFixture } from './menu.stand.ts'

/* The rules of `nuxt-stack inspect` over the pages of the menu part: the two lines, and the panel a letter opens. */
setDefaultTimeout(900_000)

let fixture: MenuFixture
let stand: Bun.Server<undefined>
let browser: Browser

/* The inspection stretches and breaks real answers, so here the API answers over the network, in front of the built portal. */
beforeAll(async () => {
  fixture = await startMenuFixture()
  const api = apiOf()
  stand = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (request.method === 'GET' && pathname.startsWith('/api/voice/files/')) {
        const { contentType, body } = mediaOf(api, pathname)
        return new Response(new Uint8Array(body), { headers: { 'content-type': contentType } })
      }
      if (/^\/api\/voice(?:\/|$)/u.test(pathname)) {
        const body: unknown = request.method === 'GET' ? undefined : await request.json()
        return Response.json(answerOf(api, request.method, pathname, body, fixture.origin))
      }
      const reply = await fetch(`${fixture.origin}${pathname}${search}`, {
        method: request.method,
        headers: request.headers,
      })
      const headers = new Headers(reply.headers)
      /* `fetch` has unpacked the body already. */
      headers.delete('content-encoding')
      headers.delete('content-length')
      return new Response(reply.body, { status: reply.status, headers })
    },
  })
  browser = await chromium.launch()
}, 600_000)
afterAll(async () => {
  await browser.close()
  await stand.stop(true)
  await fixture.stop()
})

test.each(['/transactions', '/transactions?voice=2'])('inspect finds nothing on %s', async (path) => {
  const origin = `http://127.0.0.1:${stand.port}`
  const { seen, failures } = await visit(
    { page: path, path },
    {
      open: (kind) => openWindow(browser, { origin, foreign: /^https?:\/\/(?!127\.0\.0\.1)/u, ...WINDOWS[kind] }),
      steps: STEPS,
      pressed: new Set(),
      deadline: Infinity,
    },
  )
  expect(failures).toEqual([])
  /* Marking replies as read is a write nobody asked for: it fails in silence by design, and its moment may fall into a press. */
  const found = seen.filter(({ what }) => !what.startsWith('POST /api/voice/messages/read;'))
  expect(found.map(({ step, rule, where, what }) => [step, rule, where, what])).toEqual([])
})
