/* THE PORTAL'S SIDE OF THE GATE: one call, and what became of it. Nothing here throws for a gate that is down: that is an outcome. */

import { isFields } from '../errors/fields.ts'
import { retryOnFreshConnection } from '../net/index.ts'
import { CALL_MS } from './patience.ts'
import type { GateCalls } from './protocol.ts'

export interface Gate {
  url: string
  key: string
}

/** `lost`: silence, a failure, no room for it now, or a gate that does not let this process in; worth sending again. `refused`: a defect of
 *  the call, the same again tomorrow. */
export type Reply<Call extends keyof GateCalls> =
  | { is: 'done'; answer: GateCalls[Call]['answer'] }
  | { is: 'lost' | 'refused'; why: string; status?: number }

/** The gate has no room for it now. */
export const FULL = 429
/** The gate does not know this process or this call: a key that is being changed, a rollout. The call is right, and another pod may be let in. */
export const isBarred = (status: number | undefined): boolean => status === 401 || status === 403 || status === 404

/** `undefined`: no address, so this process sends nothing. An address without a key is an error, not silence. */
export function gateFromEnv(): Gate | undefined {
  const { REALTIME_GATE_URL: address, REALTIME_GATE_KEY: key } = process.env
  if (!address) return undefined
  if (!URL.canParse(address)) throw new Error('[nuxt-stack] REALTIME_GATE_URL — не адрес')
  if (!key) throw new Error('[nuxt-stack] задан REALTIME_GATE_URL, а ключа портала REALTIME_GATE_KEY нет')
  return { url: address.replace(/\/+$/u, ''), key }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** `ms`: whoever is silent longer is down, and what waits for it holds a connection of the pool that the whole process shares. */
export async function callGate<Call extends keyof GateCalls>(
  { url, key }: Gate,
  call: Call,
  body: GateCalls[Call]['body'],
  ms = CALL_MS,
): Promise<Reply<Call>> {
  /* Outside the `try`: data that cannot be written as JSON are a defect of the caller. */
  const sent = JSON.stringify(body)
  try {
    /* A second try is safe for every call: a publication carries its `key`, the rest say how things should stand, and
       sums added twice once in a while harm nobody. */
    const { status, answer } = await retryOnFreshConnection(
      async ({ fresh, leftMs }) => {
        const response = await fetch(`${url}/v1/${call}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: sent,
          keepalive: !fresh,
          signal: AbortSignal.timeout(leftMs),
        })
        return { status: response.status, answer: parsed(await response.text()) }
      },
      { budgetMs: ms },
    )
    if (status === 200 && isFields(answer)) {
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the gate is a part of this package */
      return { is: 'done', answer: answer as GateCalls[Call]['answer'] }
    }
    const why = isFields(answer) && typeof answer.message === 'string' ? `${status} ${answer.message}` : String(status)
    const isDefect = status >= 400 && status < 500 && status !== FULL && !isBarred(status)
    return { is: isDefect ? 'refused' : 'lost', why, status }
  } catch (error) {
    return { is: 'lost', why: error instanceof Error ? error.name : typeof error }
  }
}
