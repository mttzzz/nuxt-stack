/* THE OTHER WAYS TO CENTRIFUGO ON THE STAND'S OWN HOST: where a socket does not get through, or a test has cut it, the tab tries these, and
   the page of the project in their place would be an error in its console. */

import { defineMiddleware } from 'nitro/h3'

import { RELAY_KEY } from '../gate.ts'

const WAYS = /^\/connection\/(?:http_stream|sse|emulation)$/u

export default defineMiddleware(({ req, url: { pathname, search } }, next) => {
  const address = process.env[RELAY_KEY]
  if (!address || !WAYS.test(pathname)) return next()
  const headers = new Headers(req.headers)
  for (const name of ['host', 'accept-encoding']) headers.delete(name)
  return fetch(`${address}${pathname}${search}`, { method: req.method, headers, body: req.body, signal: req.signal })
})
