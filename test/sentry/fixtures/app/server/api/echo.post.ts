import { createServer, request } from 'node:http'

import { captureException } from '@sentry/bun'
import { defineHandler, readBody } from 'nuxt/server'

/* A request with a body, where the request itself calls out with both clients and runs its own server on node:http.
   The secret comes from the environment: the SDK puts the code lines around a frame into the event. */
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
