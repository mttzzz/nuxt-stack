/* READ RETRIES without vue-query: used by both the query client and the table transport, which does not need vue-query. */

import { describeFailure, type Failure } from '../errors/index.ts'

export const RETRIES = 4

export type Verdict = Pick<Failure, 'kind' | 'status' | 'offline'>

/* A failure that passes with time: there is no response or the gateway returned 502–504. Without a network we
   do not retry: the error is visible immediately, and the network's return will refetch; a connection drop
   while the network is up is retried. */
export function isTransient({ kind, offline }: Verdict): boolean {
  return !offline && (kind === 'network' || kind === 'timeout' || kind === 'unavailable')
}

/* 1, 2, 4, 8 s; 50–100% jitter, so that after a rollout the tabs do not hit the pod in one wave. */
export function backoff(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000) * (0.5 + Math.random() * 0.5)
}

/** The retry rule is separate: a first-screen request may have its own ceiling and its own pauses. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < RETRIES && isTransient(describeFailure(error))
}

/* A pause, then a wait for a visible tab and the network: iOS kills a retry made from the background. */
function beforeRetry(delay: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    let elapsed = false
    const listening = new AbortController()
    const timer = setTimeout(() => {
      elapsed = true
      settle()
    }, delay)
    function settle() {
      /* Not a boolean: outside the browser `onLine` does not exist at all. */
      const online: unknown = globalThis.navigator?.onLine
      const ready = globalThis.document?.visibilityState !== 'hidden' && online !== false
      if (!signal?.aborted && !(elapsed && ready)) return
      listening.abort()
      clearTimeout(timer)
      if (signal?.aborted) reject(signal.reason)
      else resolve()
    }
    const options = { signal: listening.signal }
    signal?.addEventListener('abort', settle, options)
    globalThis.addEventListener?.('online', settle, options)
    globalThis.document?.addEventListener('visibilitychange', settle, options)
    settle()
  })
}

/** The same retry for reads that bypass vue-query (a table, a feed on its own `$fetch`): `$fetch` itself no longer retries. */
export async function retryRead<T>(
  run: () => Promise<T>,
  { signal, retries = RETRIES }: { signal?: AbortSignal; retries?: number } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- retries run one after another
      return await run()
    } catch (error) {
      if (signal?.aborted || attempt >= retries || !isTransient(describeFailure(error))) throw error
      // oxlint-disable-next-line no-await-in-loop -- pause between attempts
      await beforeRetry(backoff(attempt), signal)
    }
  }
}
