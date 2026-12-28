/* The server API of Centrifugo, two nodes behind one address: a call that met a dead or a silent one is made again on a new
   connection. A publication with a `key` is still written once; one without it may come twice; the rest say how things must be. */

import { createLogThrottle } from '../../sentry/runtime/utils/log-throttle.ts'
import type { Position } from '../protocol.ts'

interface Failure {
  code: number
  temporary?: boolean
}

/** A reply carries the result under the name of its command. */
export interface Reply {
  error?: Failure
  broadcast?: { responses: { error?: Failure; result?: Partial<Position> }[] }
  history?: Partial<Position>
}

/** Not one answer in the time allowed. */
export class Unreachable extends Error {}

export type Centrifugo = ReturnType<typeof createCentrifugo>

/* A silent node costs one attempt, a dead one only a pause. */
const ATTEMPT_MS = 400
const TOTAL_MS = 2_000
const PAUSE_MS = 25
/* Nodes that have lost each other each answer for themselves; this long after it they know each other again. */
const SHAKY_MS = 10_000

/* No portal has such a name. */
const PROBE = 'all:-'

export const failureOf = ({ error, broadcast }: Reply): Failure | undefined =>
  error ?? broadcast?.responses.find((response) => response.error !== undefined)?.error

function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'сбой'
  return error.name === 'TimeoutError' ? 'молчит' : error.message
}

export function createCentrifugo({ url, apiKey }: { url: string; apiKey: string }) {
  const failures = createLogThrottle(60_000)
  /* While nobody answers a call is tried once: otherwise each would hold its caller for the whole time allowed. */
  let isDown = false
  /* The last word of all, of a probe too. */
  let isUp = false
  let troubledAt = -Infinity

  async function ask<Answer>(method: string, body: object, isRepeat: boolean): Promise<Answer> {
    const response = await fetch(`${url}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ATTEMPT_MS),
      /* The connections kept open may all lead to the node that has just died. */
      keepalive: !isRepeat,
    })
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
    return await response.json()
  }

  function tell(reason: string): void {
    const suppressed = failures('')
    if (suppressed === undefined) return
    console.error(`[gate] Centrifugo не выполняет вызовы: ${reason}; таких же за это время: ${String(suppressed)}`)
  }

  /** Replies in the order of the commands; `isOrdered` when they are to be carried out in it too. */
  async function batch(commands: readonly object[], { isOrdered = false } = {}): Promise<Reply[]> {
    const deadline = performance.now() + TOTAL_MS
    let replies: Reply[] | undefined
    let reason = ''
    for (let attempt = 0; ; attempt += 1) {
      try {
        /* oxlint-disable-next-line no-await-in-loop -- attempts go one after another */
        const answer = await ask<{ replies: Reply[] }>('batch', { commands, parallel: !isOrdered }, attempt > 0)
        replies = answer.replies
        const failure = replies.map(failureOf).find((found) => found !== undefined)
        if (failure?.temporary !== true) {
          isDown = false
          isUp = true
          if (failure !== undefined) tell(`ошибка ${String(failure.code)}`)
          return replies
        }
        reason = `ошибка ${String(failure.code)}`
      } catch (error) {
        reason = reasonOf(error)
      }
      troubledAt = performance.now()
      const pause = PAUSE_MS * 2 ** attempt
      if (isDown || performance.now() + pause > deadline) break
      /* oxlint-disable-next-line no-await-in-loop */
      await Bun.sleep(pause)
    }
    isDown = true
    isUp = false
    tell(reason)
    if (replies === undefined) throw new Unreachable(reason)
    return replies
  }

  return {
    batch,
    /** How many connections are in every channel that fits the pattern, over all nodes. */
    async channels(pattern: string): Promise<Map<string, number>> {
      const { result } = await ask<{ result?: { channels: Record<string, { num_clients: number }> } }>(
        'channels',
        { pattern },
        false,
      )
      /* No result is a failure told with the status 200, not an empty list. */
      if (result === undefined) throw new Unreachable('channels')
      return new Map(Object.entries(result.channels).map(([name, { num_clients: count }]) => [name, count]))
    },
    /** Something has failed within the last seconds: what the nodes say of each other may be incomplete. */
    isShaky: (): boolean => performance.now() - troubledAt < SHAKY_MS,
    /** Takes our key and reads from Valkey: `info` and `/health` are answered without it. */
    async probe(): Promise<boolean> {
      try {
        const { error } = await ask<Reply>('history', { channel: PROBE }, true)
        isUp = error === undefined
      } catch {
        isUp = false
      }
      if (isUp) isDown = false
      return isUp
    },
    isUp: (): boolean => isUp,
  }
}
