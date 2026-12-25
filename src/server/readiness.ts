import { defineHandler, type EventHandler } from 'nitro/h3'

import { EXPIRED, withDeadline } from './deadline.ts'
import { isShuttingDown } from './shutdown.ts'

/* POD READINESS IS A ONE-TIME STARTUP BARRIER, not a check of whether a dependency is alive right now.
   The database and the pooler are shared: a probe that queries them every time would, when they blink,
   throw all pods out of rotation together, and instead of a clear application error the client would get
   a 503 from the gateway. A new pod without database access will not pass the barrier,
   and the rollout will stop at it. */

/** Dependency barrier: with a promise (`select 1`), it is passed once the promise resolves; `false`: not yet;
 *  `'off'`: not checked in this mode. */
export type StartupBarrier = () => Promise<unknown> | boolean | 'off'

type BarrierState = 'passed' | 'pending' | 'off'

/* A `fetch` wrapper, not a `response` hook: the project's plugin hooks run inside it, so a header they set
   also takes precedence over an "if not already set" header. */
const PING_TIMEOUT_MS = 1_000

function once(barrier: StartupBarrier): () => Promise<BarrierState> {
  let passed = false
  return async () => {
    if (passed) return 'passed'
    try {
      const answer = await withDeadline(Promise.resolve(barrier()), PING_TIMEOUT_MS)
      if (answer === 'off') return 'off'
      /* One direction only: a slow answer to the previous probe must not revoke a barrier that the
         next one has already passed. */
      if (answer !== false && answer !== EXPIRED) passed = true
    } catch {
      /* No answer: the next probe asks again. The reason is not put into the response: the probe is public,
         and the driver's error text can contain an address. */
    }
    return passed ? 'passed' : 'pending'
  }
}

/** Readiness endpoint: `{status:'ready'}` once all barriers are passed; 503 `starting` until then and 503
 *  `shutting_down` from SIGTERM on. A passed barrier is not asked again. */
export function defineReadiness(barriers: Record<string, StartupBarrier>): EventHandler {
  const checks = Object.entries(barriers).map(([name, barrier]) => [name, once(barrier)] as const)
  return defineHandler(async (event) => {
    if (isShuttingDown()) {
      event.res.status = 503
      return { status: 'shutting_down' }
    }
    const states = await Promise.all(checks.map(async ([name, check]) => [name, await check()] as const))
    const ready = states.every(([, state]) => state !== 'pending')
    if (!ready) event.res.status = 503
    return { status: ready ? 'ready' : 'starting', startup: Object.fromEntries(states) }
  })
}
