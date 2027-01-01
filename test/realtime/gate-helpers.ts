import { Centrifuge, type Options, type TransportEndpoint } from 'centrifuge'

import type { RealtimeKit } from '../../src/realtime/gate/kit.ts'
import type { Circle, Frame, GateCalls } from '../../src/realtime/protocol.ts'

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

/** `seen`: what there is instead, for the message. */
export async function until(
  done: () => boolean | Promise<boolean>,
  what: string,
  ms = 10_000,
  seen?: () => unknown,
): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await done())) {
    if (Date.now() > deadline) {
      throw new Error(`не дождались: ${what}${seen ? `, а есть ${JSON.stringify(await seen())}` : ''}`)
    }
    await Bun.sleep(10)
  }
}

export interface Tab {
  client: Centrifuge
  /** What has come, with the channel it came by. */
  heard: { channel: string; frame: Frame }[]
  /** Codes of the breaks after which the tab comes back. */
  breaks: number[]
  /** How many passes it has asked for. */
  passes: () => number
}

const tabs: Tab[] = []

interface TabOptions {
  user: string
  portal?: Portal
  /** Read anew for every pass, as a portal does. */
  circles: Circle[]
  isVisit?: boolean
  transports?: TransportEndpoint[]
  options?: Partial<Options>
}

const socketOf = ({ url }: Pick<RealtimeKit, 'url'>): string => `${url.replace('http', 'ws')}/connection/websocket`

/** A tab with the real SDK and passes from the gate, connected. */
export async function openTab(kit: RealtimeKit, { user, portal, circles, isVisit, transports, options }: TabOptions) {
  let passes = 0
  const client = new Centrifuge(transports ?? socketOf(kit), {
    minReconnectDelay: 10,
    maxReconnectDelay: 200,
    getToken: async () => {
      passes += 1
      const { body } = await ask(kit, 'token', { user, circles, seconds: 600, isVisit }, { portal })
      return body.token
    },
    ...options,
  })
  const tab: Tab = { client, heard: [], breaks: [], passes: () => passes }
  tabs.push(tab)
  client.on('publication', ({ channel, data }) => tab.heard.push({ channel, frame: data }))
  client.on('connecting', ({ code }) => tab.breaks.push(code))
  client.connect()
  await client.ready(10_000)
  tab.breaks.length = 0
  return tab
}

export function closeTabs(): void {
  for (const { client } of tabs.splice(0)) client.disconnect()
}

/** Bare protocol, what a person can send past the SDK. Answers with the error code of the command, `0` for none. */
export async function intruder(kit: RealtimeKit, token: string) {
  const socket = new WebSocket(socketOf(kit))
  const waiting = new Map<number, (code: number) => void>()
  let closed = 0
  socket.addEventListener('close', ({ code }) => {
    closed = code
    for (const resolve of waiting.values()) resolve(code)
  })
  socket.addEventListener('message', ({ data }) => {
    for (const line of String(data).split('\n')) {
      const { id, error }: { id?: number; error?: { code: number } } = JSON.parse(line)
      if (id !== undefined) waiting.get(id)?.(error?.code ?? 0)
    }
  })
  await new Promise((resolve) => {
    socket.addEventListener('open', resolve, { once: true })
  })
  let last = 0
  const send = (command: object): Promise<number> => {
    if (closed !== 0) return Promise.resolve(closed)
    last += 1
    const id = last
    return new Promise((resolve) => {
      waiting.set(id, resolve)
      socket.send(JSON.stringify({ id, ...command }))
    })
  }
  const connected = await send({ connect: { token } })
  return { connected, send, close: () => socket.close() }
}
