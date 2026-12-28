import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { type Circle, JOIN_SECONDS } from '../../src/realtime/protocol.ts'
import { ask, intruder, KEYS, REDIS, until } from './gate-helpers.ts'

/* THE CHANNELS OF QUERIES carry rows, so what counts is how long somebody hears them who may not any more, in every order of the calls. The
   person here is one who does not obey: a bare socket that keeps every pass it was ever given. */

setDefaultTimeout(60_000)

let kit: RealtimeKit
beforeAll(async () => {
  kit = await startRealtime({ portals: KEYS, redis: REDIS })
})
afterAll(() => kit?.stop())

let last = 0
function names() {
  last += 1
  const circle: Circle = `group/${String(last)}-${crypto.randomUUID()}`
  return { circle, query: `item/~query/${circle}/12345678-list` as Circle, user: `u-${crypto.randomUUID()}` }
}
const passOf = async (user: string, query: Circle, seconds = 60, joinSeconds = JOIN_SECONDS) =>
  (await ask(kit, 'itemToken', { user, circle: query, seconds, joinSeconds })).body

async function open(user: string, circles: Circle[]) {
  const { body } = await ask(kit, 'token', { user, circles, seconds: 600 })
  const socket = await intruder(kit, body.token)
  expect(socket.connected).toBe(0)
  return socket
}
/** Is the person in the channel? By the count of Centrifugo itself. */
const isIn = async (query: Circle) => {
  const response = await fetch(`${kit.api}/api/channels`, {
    method: 'POST',
    headers: { 'x-api-key': kit.apiKey },
    body: JSON.stringify({ pattern: `*${query.slice('item/'.length)}` }),
  })
  const { result } = (await response.json()) as { result: { channels: Record<string, unknown> } }
  return Object.keys(result.channels).length > 0
}
const msUntilOut = async (query: Circle, ms: number) => {
  const at = performance.now()
  await until(async () => !(await isIn(query)), 'the person is off', ms)
  return performance.now() - at
}

test('the pass is good for joining for seconds, and the stay has an end of its own', async () => {
  const { circle, query, user } = names()
  const tab = await open(user, [circle])
  expect((await ask(kit, 'itemToken', { user, circle: query, seconds: 60, joinSeconds: 6 })).status).toBe(422)

  const old = await passOf(user, query, 60, 1)
  await Bun.sleep(2_100)
  expect(await tab.send({ subscribe: { channel: old.channel, token: old.token } })).not.toBe(0)

  /* Centrifugo looks at the end of a stay by its own clock: up to 37 s after it, 23 measured. Not waited for here. */
  const { token } = await passOf(user, query, 60, 5)
  const { exp, expire_at: end } = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString())
  expect(end - exp).toBe(55)
  tab.close()
})

test('who listens is counted by the gate', async () => {
  const { circle, query, user } = names()
  const tab = await open(user, [circle])
  const { channel, token } = await passOf(user, query)
  await tab.send({ subscribe: { channel, token } })
  await until(
    async () => (await ask(kit, 'listeners', { circles: [query, circle] })).body.counts.join() === '1,1',
    'both are counted',
  )
  tab.close()
  await until(async () => (await ask(kit, 'listeners', { circles: [query] })).body.counts[0] === 0, 'nobody', 5_000)
})

test('who leaves the circle is taken off its queries, and of its queries alone', async () => {
  const { circle, query, user } = names()
  const other = names()
  const tab = await open(user, [circle, other.circle])
  for (const each of [query, other.query]) {
    const { channel, token } = await passOf(user, each)
    expect(await tab.send({ subscribe: { channel, token } })).toBe(0)
  }
  await Bun.sleep(1_100)
  await ask(kit, 'move', { user, join: [], leave: [circle] })
  expect(await msUntilOut(query, 1_000)).toBeLessThan(300)
  expect(await isIn(other.query)).toBe(true)
  tab.close()
})

test.each([['move'], ['disconnect']] as const)(
  'a pass given before `%s` and used after it: heard for some seconds and not for a minute',
  async (call) => {
    const { circle, query, user } = names()
    let tab = await open(user, [circle])
    const { channel, token } = await passOf(user, query)
    await (call === 'move' ? ask(kit, 'move', { user, join: [], leave: [circle] }) : ask(kit, 'disconnect', { user }))
    if (call === 'disconnect') tab = await open(user, [circle])
    await Bun.sleep(3_500)
    expect(await tab.send({ subscribe: { channel, token } })).toBe(0)
    await Bun.sleep(100)
    expect(await isIn(query)).toBe(true)
    expect(await msUntilOut(query, 10_000)).toBeLessThan(4_000)
    tab.close()
  },
)
