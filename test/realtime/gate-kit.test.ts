import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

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
