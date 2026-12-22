import { createServer, request } from 'node:http'

import { captureException } from '@sentry/bun'
import { defineHandler, readBody } from 'nuxt/server'

/* Запрос с телом, который сам ходит наружу обоими клиентами и держит свой сервер на node:http. Секрет — из окружения: строки кода вокруг
   кадра SDK кладёт в событие. */
export default defineHandler(async (event) => {
  await readBody(event)
  const { INNER_SECRET, UPSTREAM_URL } = process.env
  const upstream = `${UPSTREAM_URL}/orders?phone=${INNER_SECRET}`
  await fetch(upstream)
  await new Promise((resolve) => {
    request(upstream, (response) => response.resume().on('end', resolve)).end()
  })
  captureException(new Error('echo'))

  const inner = createServer((incoming, response) => {
    captureException(new Error('inner server'))
    incoming.resume().on('end', () => response.end())
  })
  await new Promise<void>((resolve) => inner.listen(0, '127.0.0.1', resolve))
  const { port } = inner.address() as { port: number }
  await fetch(`http://127.0.0.1:${port}/?token=${INNER_SECRET}`, { method: 'POST', body: INNER_SECRET })
  inner.close()
  return { ok: true }
})
