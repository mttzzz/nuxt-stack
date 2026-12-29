import { afterAll, beforeAll, expect, setDefaultTimeout, spyOn, test } from 'bun:test'

import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { ask, KEYS, REDIS } from './gate-helpers.ts'

setDefaultTimeout(60_000)

let kit: RealtimeKit
beforeAll(async () => {
  kit = await startRealtime({ portals: KEYS, redis: REDIS })
})
afterAll(() => kit?.stop())

const health = (url: string): Promise<number | undefined> =>
  fetch(`${url}/connection/websocket`).then(
    ({ status }) => status,
    () => undefined,
  )

test('a node is killed and started again on its own port, the gate too', async () => {
  const [node] = kit.nodes
  const before = await health(node!.url)
  expect(before).toBeGreaterThan(0)
  await node!.kill()
  expect(await health(node!.url)).toBeUndefined()
  await node!.start()
  expect(await health(node!.url)).toBe(before)

  await kit.gateProcess.kill()
  await expect(ask(kit, 'token', { user: '1', circles: [], seconds: 60 })).rejects.toThrow()
  await kit.gateProcess.start()
  expect(await ask(kit, 'token', { user: '1', circles: [], seconds: 60 })).toMatchObject({ status: 200 })
})

const neighbour = ({ url }: Request): Response =>
  new Response(null, { status: new URL(url).pathname.startsWith('/api/') ? 401 : 200 })

/* The port was free when it was chosen; somebody else is there by the time the program listens. */
test.each(['CENTRIFUGO_HTTP_SERVER_PORT', 'CENTRIFUGO_HTTP_SERVER_INTERNAL_PORT', 'PORT'])(
  'a port taken at the last moment (%s) is changed for another',
  async (variable) => {
    const { spawn } = Bun
    let stranger: { port: number; stop: () => unknown } | undefined
    const spy = spyOn(Bun, 'spawn').mockImplementation(((
      command: string[],
      options: { env: Record<string, string> },
    ) => {
      const port = options.env[variable]
      /* A kit of a neighbour: healthy, and with a key of its own. */
      if (port !== undefined) {
        stranger ??= Bun.serve({ hostname: '127.0.0.1', port: Number(port), fetch: neighbour }) as never
      }
      return spawn(command, options)
    }) as never)
    try {
      const small = await startRealtime({ portals: KEYS })
      expect(await ask(small, 'token', { user: '1', circles: [], seconds: 60 })).toMatchObject({ status: 200 })
      expect([small.gate, small.nodes[0]!.url]).not.toContain(`http://127.0.0.1:${String(stranger!.port)}`)
      await small.stop()
    } finally {
      spy.mockRestore()
      stranger?.stop()
    }
  },
)

test('without Redis there is one node with its own memory', async () => {
  const small = await startRealtime({ portals: KEYS })
  try {
    expect(small.nodes).toHaveLength(1)
    expect(await ask(small, 'publish', { messages: [{ to: ['all'], frame: { t: 'orders' } }] })).toEqual({
      status: 200,
      body: { published: [{ offset: 1, epoch: expect.any(String) }] },
    })
  } finally {
    await small.stop()
  }
  expect(await health(small.url)).toBeUndefined()
})
