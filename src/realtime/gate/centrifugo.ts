/* The server API of Centrifugo, two nodes behind one address: a call that met a dead or a silent one is made again on a new
   connection. A publication with a `key` is still written once; one without it may come twice; the rest say how things must be. */

import { createLogThrottle } from '../../sentry/runtime/utils/log-throttle.ts'
import { EXPIRED, withDeadline } from '../../server/deadline.ts'
import { ATTEMPT_MS, GATE_MS } from '../patience.ts'
import type { Position } from '../protocol.ts'

interface Failure {
  code: number
  temporary?: boolean
}

/** A reply carries the result under the name of its command. */
export interface Reply {
  error?: Failure
  broadcast?: { responses: { error?: Failure; result?: Partial<Position> }[] }
  publish?: Partial<Position>
  history?: Partial<Position> & { publications?: { data: Record<string, unknown>; offset?: number }[] }
  channels?: { channels: Record<string, { num_clients: number }> }
  info?: { nodes: unknown[] }
}

/** Not one answer in the time allowed. */
export class Unreachable extends Error {}

export type Centrifugo = ReturnType<typeof createCentrifugo>

/* After an attempt that has failed at once: a dead node. */
const PAUSE_MS = 25

/* No portal has such a name. */
export const PROBE = 'all:-'

export const failureOf = ({ error, broadcast }: Reply): Failure | undefined =>
  error ?? broadcast?.responses.find((response) => response.error !== undefined)?.error

/* `subscribe` for a person one of whose connections is in the circle, a tab that was quick to come back with the new pass, say. His others
   are taken in all the same. */
const isInAlready = (command: object | undefined, { error }: Reply): boolean =>
  error?.code === 107 && command !== undefined && 'subscribe' in command

function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'сбой'
  return error.name === 'TimeoutError' ? 'молчит' : error.message
}

interface Tried {
  attempt: Promise<Tried>
  replies?: Reply[]
  failure?: Failure | undefined
  /** Of one without replies. */
  reason?: string
}

/** What the answers say of the engine behind the nodes, its Valkey. A node that is silent says nothing of it. */
export interface EngineWatch {
  /** It has refused a call. */
  failed: () => void
  /** It has carried one out. */
  carried: () => void
}

export function createCentrifugo({ url, apiKey, nodes }: { url: string; apiKey: string; nodes: number }) {
  let engine: EngineWatch | undefined
  const failures = createLogThrottle(60_000)
  /* While nobody answers a call is tried once: otherwise each would hold its caller for the whole time allowed. */
  let isDown = false
  /* The last word of all, of a probe too. */
  let isUp = false
  /* How long the last answer took. A node that hangs has none, so only slowness of the whole makes the gate wait before it tries beside. */
  let usualMs = 0
  const patience = (): number => Math.min(Math.max(ATTEMPT_MS, 2 * usualMs), GATE_MS)

  async function ask<Answer>(method: string, body: object, isRepeat: boolean, signal: AbortSignal): Promise<Answer> {
    const startedAt = performance.now()
    const response = await fetch(`${url}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify(body),
      signal,
      /* The connections kept open may all lead to the node that has just died. */
      keepalive: !isRepeat,
    })
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
    const answer: Answer = await response.json()
    usualMs = performance.now() - startedAt
    return answer
  }

  function tell(reason: string): void {
    const suppressed = failures('')
    if (suppressed === undefined) return
    console.error(`[gate] Centrifugo не выполняет вызовы: ${reason}; таких же за это время: ${String(suppressed)}`)
  }

  /** Replies in the order of the commands; `isOrdered` when they are to be carried out in it too. `deadline` by `performance.now()`. */
  async function batch(
    commands: readonly object[],
    { isOrdered = false, deadline = performance.now() + GATE_MS } = {},
  ): Promise<Reply[]> {
    const isOnce = isDown
    const end = isOnce ? Math.min(deadline, performance.now() + patience()) : deadline
    const over = new AbortController()
    /* A slow attempt is not given up: what it does is being done, and an answer that comes late is an answer. */
    const flying = new Set<Promise<Tried>>()
    let count = 0
    function launch(): void {
      const isRepeat = count > 0
      count += 1
      const attempt: Promise<Tried> = ask<{ replies: Reply[] }>(
        'batch',
        { commands, parallel: !isOrdered },
        isRepeat,
        over.signal,
      ).then(
        ({ replies: given }) => {
          const replies = given.map((reply, at) => (isInAlready(commands[at], reply) ? {} : reply))
          return { attempt, replies, failure: replies.map(failureOf).find((found) => found !== undefined) }
        },
        (error: unknown) => ({ attempt, reason: reasonOf(error) }),
      )
      flying.add(attempt)
    }

    let known: Reply[] | undefined
    let reason = 'молчит'
    let pause = PAUSE_MS
    let nextAt = performance.now()
    try {
      for (let now = nextAt; now < end; now = performance.now()) {
        /* What is left at the very end belongs to those on the way. */
        const isWorth = flying.size === 0 || end - now >= ATTEMPT_MS
        if (now >= nextAt && !(isOnce && count > 0)) {
          if (isWorth) launch()
          nextAt = now + patience()
        }
        if (isOnce && flying.size === 0) break
        const wait = Math.min(isOnce ? end : nextAt, end) - now
        if (flying.size === 0) {
          /* oxlint-disable-next-line no-await-in-loop -- attempts go one after another */
          await Bun.sleep(wait)
          continue
        }
        /* oxlint-disable-next-line no-await-in-loop */
        const tried = await withDeadline(Promise.race(flying), wait)
        if (tried === EXPIRED) continue
        const { attempt, replies, failure } = tried
        flying.delete(attempt)
        reason = tried.reason ?? `ошибка ${String(failure?.code)}`
        if (replies !== undefined && failure?.temporary === true) engine?.failed()
        if (replies !== undefined && failure?.temporary !== true) {
          isDown = false
          isUp = true
          engine?.carried()
          if (failure !== undefined) tell(reason)
          return replies
        }
        known = replies ?? known
        nextAt = Math.min(nextAt, performance.now() + pause)
        pause *= 2
      }
    } finally {
      over.abort()
    }
    isDown = true
    isUp = false
    tell(reason)
    if (known === undefined) throw new Unreachable(reason)
    return known
  }

  return {
    batch,
    watchEngine(watch: EngineWatch): void {
      engine = watch
    },
    /** How many connections are in every channel that fits the pattern. `isWhole`: all nodes have answered. A node that has
     *  lost the others, and after a failure of Valkey each of them has, answers for itself alone and without an error; it
     *  is known by the nodes it counts before and after the question. */
    async channels(pattern: string): Promise<{ counts: Map<string, number>; isWhole: boolean }> {
      const { replies } = await ask<{ replies: Reply[] }>(
        'batch',
        { commands: [{ info: {} }, { channels: { pattern } }, { info: {} }] },
        false,
        AbortSignal.timeout(patience()),
      )
      const [before, found, after] = replies
      /* No result is a failure told with the status 200, not an empty list. */
      if (found?.channels === undefined) throw new Unreachable('channels')
      return {
        counts: new Map(Object.entries(found.channels.channels).map(([name, { num_clients: count }]) => [name, count])),
        isWhole: [before, after].every((reply) => (reply?.info?.nodes.length ?? 0) >= nodes),
      }
    },
    /** Takes our key and reads from Valkey: `info` and `/health` are answered without it. The one that finds out that a slow one is not dead. */
    async probe(): Promise<boolean> {
      try {
        const { error } = await ask<Reply>('history', { channel: PROBE }, true, AbortSignal.timeout(GATE_MS))
        isUp = error === undefined
      } catch {
        isUp = false
      }
      if (isUp) {
        isDown = false
        /* That it is away counts only when a call was refused: to a gate nobody calls nothing was lost. */
        engine?.carried()
      }
      return isUp
    },
    isUp: (): boolean => isUp,
  }
}
