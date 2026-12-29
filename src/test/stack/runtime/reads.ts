/* WHAT EACH ROUTE ASKS OF THE DATABASE, on the stand alone. postgres.js tells of every query on its diagnostics channel, and the context it
   is asked in says whose it is: of the request, of a run that many requests wait for, or of nobody's answer, as the reading of the session.
   By route and for the whole life of the stand: an answer from the memory of the pod asks nothing, and what the same route has asked before
   still stands. */

import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'

import { defineMiddleware } from 'nitro/h3'

import { noteAsking } from '../../../server/asking.ts'
import { READS_PATH, ROUTE_HEADER } from '../reads.ts'

interface Asking {
  texts: Set<string>
  /** What is asked after the answer is not what it is made of. */
  isOver: boolean
}

const asking = new AsyncLocalStorage<Asking | undefined>()
const reads = new Map<string, Set<string>>()

subscribe('tracing:postgres:query:start', (message) => {
  const mine = asking.getStore()
  const { query } = message as { query?: string | null }
  if (mine && !mine.isOver && query) mine.texts.add(query)
})

async function noting<Value>(name: string, work: () => Promise<Value>): Promise<Value> {
  const texts = reads.get(name) ?? new Set()
  reads.set(name, texts)
  const mine: Asking = { texts, isOver: false }
  try {
    return await asking.run(mine, work)
  } finally {
    mine.isOver = true
  }
}
const nameOf = (route: string): string => `GET ${route}`

noteAsking((route, work) => (route === undefined ? asking.run(undefined, work) : noting(nameOf(route), work)))

export default defineMiddleware(async (event, next) => {
  const { pathname } = event.url
  if (pathname === READS_PATH) {
    return Response.json(Object.fromEntries(Array.from(reads, ([route, texts]) => [route, [...texts]])))
  }
  if (event.req.method !== 'GET' || !pathname.startsWith('/api/') || pathname.startsWith('/api/auth/')) return next()

  const name = nameOf(event.context.matchedRoute?.route ?? pathname)
  event.res.headers.set(ROUTE_HEADER, name)
  return noting(name, async () => next())
})
