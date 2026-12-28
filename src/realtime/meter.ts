/* WHAT A READ COSTS: its time, and that of its statements as postgres.js tells of them (https://github.com/porsager/postgres#tracing). Whose a
   statement is says the context it was made in, so a run for many is metered by itself and not with the one who has set it going. */

import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'

import { isFields } from '../errors/fields.ts'
import { count } from './stats.ts'

export interface Cost {
  seconds: number
  /** Of the statements, the wait for a free connection included; those at the same time are added up. */
  databaseSeconds: number
}

const asking = new AsyncLocalStorage<Cost>()
let isListening = false

function listen(): void {
  isListening = true
  const asked = new WeakMap<object, { cost: Cost; at: number }>()
  subscribe('tracing:postgres:query:start', (query) => {
    const cost = asking.getStore()
    if (cost && isFields(query)) asked.set(query, { cost, at: performance.now() })
  })
  subscribe('tracing:postgres:query:asyncEnd', (query) => {
    const own = isFields(query) ? asked.get(query) : undefined
    if (own) own.cost.databaseSeconds += (performance.now() - own.at) / 1000
  })
}

/** `done` hears of work that has failed too: it has cost no less. */
export async function metered<Value>(work: () => Promise<Value>, done: (cost: Cost) => void): Promise<Value> {
  if (!isListening) listen()
  const cost: Cost = { seconds: 0, databaseSeconds: 0 }
  const startedAt = performance.now()
  try {
    return await asking.run(cost, work)
  } finally {
    cost.seconds = (performance.now() - startedAt) / 1000
    done(cost)
  }
}

/** The work has been done once, for one read or for all who waited. */
export const countRun =
  (route: string) =>
  ({ seconds, databaseSeconds }: Cost): void => {
    count('runs', 1, route)
    count('run_seconds', seconds, route)
    count('run_database_seconds', databaseSeconds, route)
  }
