import type { RealtimeKit } from '../../src/realtime/gate/kit.ts'
import type { GateCalls } from '../../src/realtime/protocol.ts'

export const REDIS = `redis://${process.env.HOSTSTACK_REDIS_HOST ?? '127.0.0.1'}:${process.env.HOSTSTACK_REDIS_PORT ?? '6379'}`

export const KEYS = { 'my-app': 'a'.repeat(40), other: 'b'.repeat(40) } as const
export type Portal = keyof typeof KEYS

export interface Answer<Name extends keyof GateCalls> {
  status: number
  body: GateCalls[Name]['answer'] & { message?: string }
}

/** A call of a portal's server, `my-app` by default. `body` may be wrong on purpose. */
export async function ask<Name extends keyof GateCalls>(
  { gate }: Pick<RealtimeKit, 'gate'>,
  call: Name,
  body: GateCalls[Name]['body'] | Record<string, unknown>,
  { portal = 'my-app', key = KEYS[portal] }: { portal?: Portal; key?: string } = {},
): Promise<Answer<Name>> {
  const response = await fetch(`${gate}/v1/${call}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}
