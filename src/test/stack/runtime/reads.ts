/* WHAT EACH ROUTE ASKS OF THE DATABASE, on the stand alone. postgres.js tells of every query on its diagnostics channel, and the context of
   the request says whose it is. By route and for the whole life of the stand: an answer from the memory of the pod asks nothing, and what
   the same route has asked before still stands. */

import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'

import { defineMiddleware } from 'nitro/h3'

import { isReaderRegistered, requestSession } from '../../../access/server/session.ts'
import { READS_PATH, ROUTE_HEADER } from '../reads.ts'

interface Asking {
  texts: Set<string>
  /** What is asked after the answer is not what it is made of. */
  isOver: boolean
}

const asking = new AsyncLocalStorage<Asking>()
/** The read of the session goes before every answer and is no part of it, when a handler asks by itself too. */
const ofSession = new Set<string>()
const reads = new Map<string, Set<string>>()

subscribe('tracing:postgres:query:start', (message) => {
  const mine = asking.getStore()
  const { query } = message as { query?: string | null }
  if (mine && !mine.isOver && query && !ofSession.has(query)) mine.texts.add(query)
})

export default defineMiddleware(async (event, next) => {
  const { pathname } = event.url
  if (pathname === READS_PATH) {
    return Response.json(Object.fromEntries(Array.from(reads, ([route, texts]) => [route, [...texts]])))
  }
  if (event.req.method !== 'GET' || !pathname.startsWith('/api/') || pathname.startsWith('/api/auth/')) return next()

  /* Kept for the event: the wrapper of the handler will not ask again. */
  if (isReaderRegistered()) await asking.run({ texts: ofSession, isOver: false }, () => requestSession(event))

  const route = `GET ${event.context.matchedRoute?.route ?? pathname}`
  const texts = reads.get(route) ?? new Set()
  reads.set(route, texts)
  const mine: Asking = { texts, isOver: false }
  event.res.headers.set(ROUTE_HEADER, route)
  try {
    return await asking.run(mine, async () => next())
  } finally {
    mine.isOver = true
  }
})
