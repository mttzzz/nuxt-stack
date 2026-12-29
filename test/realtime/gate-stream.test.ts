import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { RedisClient } from 'bun'

import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { createLimits } from '../../src/realtime/gate/limits.ts'
import { type Position, STREAM_START } from '../../src/realtime/protocol.ts'
import { ask, closeTabs, intruder, KEYS, openTab, type Portal, REDIS, until } from './gate-helpers.ts'

/* The answer of a model over the real gate and two nodes of the real Centrifugo: `my-app` has streams, `other` has none. */

setDefaultTimeout(60_000)

let kit: RealtimeKit
beforeAll(async () => {
  kit = await startRealtime({ portals: KEYS, streams: { 'my-app': 2 }, redis: REDIS })
})
afterAll(() => kit?.stop())
afterEach(closeTabs)

const own = () => `stream/${crypto.randomUUID()}` as const
type Name = ReturnType<typeof own>
const frame = (n: number, size = 0) => ({ t: 'frame', d: { n, text: 'x'.repeat(size) } })
const say = (to: Name, n: number, rest: object = {}, size = 0) =>
  ask(kit, 'publish', { messages: [{ to: [to], frame: frame(n, size), ...rest }] })
const offsets = (published: (Position | false)[]) => published.map((position) => position && position.offset)
const written = async (to: Name, n: number, size = 0): Promise<Position> => {
  const { body } = await say(to, n, {}, size)
  return body.published[0] as Position
}
const passOf = async (user: string, circle: string, seconds = 60) =>
  (await ask(kit, 'itemToken', { user, circle, seconds })).body

/** A tab that has joined the stream after `since`. */
async function follow(
  to: Name,
  since: Position,
  { user = '1', seconds, passes = 1 }: { user?: string; seconds?: number; passes?: number } = {},
) {
  const tab = await openTab(kit, { user, circles: ['all'] })
  const heard: number[] = []
  const joins: boolean[] = []
  let asked = 0
  const { channel } = await passOf(user, to)
  const subscription = tab.client.newSubscription(channel, {
    since,
    async getToken() {
      asked += 1
      return (await passOf(user, to, asked > passes ? 60 : seconds)).token
    },
  })
  subscription.on('subscribed', ({ recovered }) => joins.push(recovered))
  subscription.on('publication', ({ data }) => heard.push(data.d.n))
  subscription.subscribe()
  await subscription.ready(5000)
  return { ...tab, heard, joins, asked: () => asked }
}
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => from + at)

describe('what a call answers', () => {
  test('the position of exactly that frame, an empty one too; said again, of the first', async () => {
    const [to, other] = [own(), own()]
    const first = await say(to, 1, { key: 'a' })
    await say(to, 2, { key: 'b' })
    expect(first).toEqual({ status: 200, body: { published: [{ offset: 1, epoch: expect.any(String) }] } })
    expect(await say(to, 1, { key: 'a' })).toEqual(first)
    const empty = await ask(kit, 'publish', { messages: [{ to: [to], frame: { t: 'frame', d: {} } }] })
    expect(offsets(empty.body.published)).toEqual([3])

    const messages = [
      [to, 'c'],
      [other, 'a'],
      [to, 'd'],
      [to, 'e'],
    ].map(([name, key], at) => ({ to: [name], frame: frame(at), key }))
    const batch = await ask(kit, 'publish', { messages })
    expect(offsets(batch.body.published)).toEqual([4, 1, 5, 6])
    await say(to, 7)
    expect(await ask(kit, 'publish', { messages })).toEqual(batch)
  })

  test('one that was given up and comes late does not stand after a newer one', async () => {
    const to = own()
    const tab = await follow(to, STREAM_START)
    const answers: (number | false)[] = []
    for (const seq of [1, 3, 2, 4, 3, 1]) {
      const { body } = await say(to, seq, { seq, key: `k${String(seq)}` })
      answers.push(...offsets(body.published))
    }
    await until(() => tab.heard.includes(4), 'the last')
    expect(tab.heard).toEqual([1, 3, 4])
    /* Never the place of a newer one; the last two are said again, by their keys. */
    expect(answers).toEqual([1, 2, false, 3, 2, 1])
    /* A producer that does not know that another has taken its work over. */
    const late = { messages: [5, 2, 6].map((seq) => ({ to: [to], frame: frame(seq), seq })) }
    expect(offsets((await ask(kit, 'publish', late)).body.published)).toEqual([4, false, 5])
  })

  test('a producer that counts from the beginning again is not told that its frames stand there', async () => {
    const to = own()
    for (const n of numbers(1, 3)) await say(to, n, { seq: n, key: `one/${String(n)}` })
    const answers = []
    for (const n of numbers(1, 4))
      answers.push(...offsets((await say(to, n, { seq: n, key: `two/${String(n)}` })).body.published))
    expect(answers).toEqual([false, false, false, 4])
    expect(offsets((await say(to, 2, { seq: 2, key: 'one/2' })).body.published)).toEqual([2])
  })

  test('256 KB of the portal are a frame, more is refused', async () => {
    const to = own()
    const tab = await follow(to, STREAM_START)
    expect((await say(to, 1, {}, 256 * 1024)).status).toBe(200)
    await until(() => tab.heard.length === 1, 'the frame')
    expect((await say(to, 2, {}, 258 * 1024)).status).toBe(413)
  })

  test.each<
    [
      status: number,
      what: string,
      call: 'publish' | 'itemToken' | 'token' | 'move',
      body: Record<string, unknown>,
      portal: Portal,
    ]
  >([
    [
      403,
      'a frame of a portal without streams',
      'publish',
      { messages: [{ to: ['stream/1'], frame: frame(1) }] },
      'other',
    ],
    [403, 'a pass of a portal without streams', 'itemToken', { user: '1', circle: 'stream/1', seconds: 60 }, 'other'],
    [
      403,
      'a stream of a neighbour',
      'publish',
      { messages: [{ to: ['stream/1'], frame: frame(1), portal: 'other' }] },
      'my-app',
    ],
    [422, 'two streams', 'publish', { messages: [{ to: ['stream/1', 'stream/2'], frame: frame(1) }] }, 'my-app'],
    [
      422,
      'a frame and a mark in one call',
      'publish',
      {
        messages: [
          { to: ['stream/1'], frame: frame(1) },
          { to: ['all'], frame: { t: 'x' } },
        ],
      },
      'my-app',
    ],
    [422, 'no name', 'publish', { messages: [{ to: ['stream/'], frame: frame(1) }] }, 'my-app'],
    [422, 'a number that is none', 'publish', { messages: [{ to: ['stream/1'], frame: frame(1), seq: 0 }] }, 'my-app'],
    [422, 'a stream in a pass for a connection', 'token', { user: '1', circles: ['stream/1'], seconds: 60 }, 'my-app'],
    [422, 'a stream joined by the server', 'move', { user: '1', join: ['stream/1'], leave: [] }, 'my-app'],
  ])('%d: %s', async (status, _what, call, body, portal) => {
    expect((await ask(kit, call, body, { portal })).status).toBe(status)
  })
})

describe('who hears it', () => {
  test('whoever has a pass for it, on either node, and nobody else', async () => {
    const [to, other] = [own(), own()]
    const tabs = await Promise.all([follow(to, STREAM_START), follow(to, STREAM_START, { user: '2' })])
    const { channel } = await passOf('3', to)
    const { token } = (await ask(kit, 'token', { user: '3', circles: ['all', 'user/3'], seconds: 60 })).body
    const alien = (await ask(kit, 'token', { user: '3', circles: ['all'], seconds: 60 }, { portal: 'other' })).body
    for (const [connection, pass] of [
      [token, undefined],
      [token, token],
      [token, (await passOf('3', other)).token],
      [token, (await passOf('2', to)).token],
      [alien.token, (await passOf('3', to)).token],
    ]) {
      const person = await intruder(kit, connection!)
      expect(person.connected).toBe(0)
      expect(await person.send({ subscribe: { channel, token: pass, recover: true } })).not.toBe(0)
      person.close()
    }
    await say(to, 1)
    for (const { heard } of tabs) await until(() => heard.length === 1, 'the frame')
  })

  test('a pass renews itself while the frames go on', async () => {
    const to = own()
    const tab = await follow(to, STREAM_START, { seconds: 1, passes: 2 })
    for (const n of numbers(1, 60)) {
      await say(to, n)
      await Bun.sleep(50)
    }
    await until(() => tab.heard.length >= 60, 'all of them')
    expect(tab.heard).toEqual(numbers(1, 60))
    expect(tab.asked()).toBeGreaterThan(2)
    expect(tab.breaks).toEqual([])
  })
})

describe('a tab that comes back', () => {
  test('gets five hundred frames; one more, and it is told that they cannot be had', async () => {
    const to = own()
    const first = await written(to, 1)
    for (const n of numbers(2, 501)) await say(to, n)
    const near = await follow(to, first)
    await until(() => near.heard.length === 500, 'five hundred')
    expect(near.joins).toEqual([true])
    expect(near.heard).toEqual(numbers(2, 501))
    await say(to, 502)
    await until(() => near.heard.length === 501, 'the next one')

    const far = await follow(to, first, { user: '2' })
    expect(far.joins).toEqual([false])
    await say(to, 503)
    await until(() => far.heard.length === 1, 'what comes later')
    expect(far.heard).toEqual([503])
  })

  test('a history of over a megabyte comes in one piece, and nobody is thrown out for being slow', async () => {
    const to = own()
    const first = await written(to, 1)
    /* What two gates let in at most, each counting its own: written past them. */
    const { epoch } = first
    for (const n of numbers(2, 7)) {
      await fetch(`${kit.api}/api/publish`, {
        method: 'POST',
        headers: { 'x-api-key': kit.apiKey },
        body: JSON.stringify({ channel: to.replace('/', ':my-app.'), data: frame(n, 256 * 1024) }),
      })
    }
    const tab = await follow(to, { offset: 1, epoch })
    await until(() => tab.heard.length === 6, 'all of them')
    await Bun.sleep(300)
    expect(tab.breaks).toEqual([])
  })
})

test('no room for all histories: the streams go on, whoever listens notices nothing, and the marks have their own room', async () => {
  const names = Array.from({ length: 8 }, own)
  const tabs = await Promise.all(names.map((to) => follow(to, STREAM_START)))
  const [silent, ...talking] = names as [Name, ...Name[]]
  const early = await written(silent, 1, 200_000)
  const later: Position[] = []
  /* 2 MiB are given to the portal, and it writes six. */
  for (const n of numbers(1, 30)) {
    for (const to of talking) later.push(await written(to, n, 30_000))
    expect((await ask(kit, 'publish', { messages: [{ to: ['group/a'], frame: { t: 'mark' } }] })).status).toBe(200)
  }
  await until(() => tabs.slice(1).every(({ heard }) => heard.length === 30), 'every frame')
  for (const { heard, breaks } of tabs.slice(1)) expect([heard, breaks]).toEqual([numbers(1, 30), []])

  await say(silent, 2)
  await until(() => tabs[0]!.heard.length === 2, 'the silent one speaks')
  const back = await follow(silent, { ...early, offset: 0 }, { user: '2' })
  expect(back.joins).toEqual([false])
  const last = await follow(names.at(-1)!, later.at(-8)!, { user: '3' })
  expect(last.joins).toEqual([true])
  const text = await (await fetch(`${kit.gate}/metrics`)).text()
  expect(Number(/gate_streams_bytes\{portal="my-app"\} (?<n>\S+)/u.exec(text)!.groups!.n)).toBeWithin(
    1,
    2 * 1024 * 1024,
  )
  expect(text).toMatch(/^realtime_gate_given_up_total\{portal="my-app"\} [1-9]/mu)
})

test('a history that was given up: a tab that stands at its top lacks nothing, one before it does', async () => {
  const to = own()
  const before = await written(to, 1)
  const top = await written(to, 2)
  const given = await fetch(`${kit.api}/api/history_remove`, {
    method: 'POST',
    headers: { 'x-api-key': kit.apiKey },
    body: JSON.stringify({ channel: to.replace('/', ':my-app.') }),
  })
  expect(await given.json()).toEqual({ result: {} })
  const [there, behind] = [await follow(to, top), await follow(to, before, { user: '2' })]
  expect([there.joins, behind.joins]).toEqual([[true], [false]])
  await say(to, 3)
  await until(() => there.heard.length === 1 && behind.heard.length === 1, 'the next one')
})

test('one node that keeps everything in its own memory, as in `nuxt dev`, knows numbers and keys too', async () => {
  const small = await startRealtime({ portals: KEYS })
  try {
    const answers: (number | false)[] = []
    for (const [seq, key] of [[1], [3], [2], [3], [undefined, 'a'], [undefined, 'b'], [undefined, 'a']] as const) {
      const messages = [{ to: ['stream/1'], frame: frame(1), seq, key }]
      answers.push(...offsets((await ask(small, 'publish', { messages })).body.published))
    }
    expect(answers).toEqual([1, 2, false, 2, 3, 4, 3])
  } finally {
    await small.stop()
  }
})

test('Valkey keeps less than the gate counts, and not much less', async () => {
  const redis = new RedisClient(REDIS)
  /* As in the cluster. */
  await redis.send('CONFIG', ['SET', 'stream-node-max-bytes', '1024'])
  for (const [size, hasNumber, ratio] of [
    [100, false, 1.4],
    [100, true, 2],
    [900, true, 1.3],
    [2500, false, 1.4],
  ] as const) {
    const to = own()
    const limits = createLimits(new Map(), new Map([['my-app', 100]]))
    for (const n of numbers(1, 100)) {
      const { body } = await say(to, n, { seq: hasNumber ? n : undefined }, size)
      const payload = JSON.stringify(frame(n, size)).length
      limits.keepFrame('my-app', to, body.published[0] as Position, { payload, hasKey: !hasNumber })
    }
    let bytes = 0
    for (const key of await redis.keys(`*stream:my-app.${to.slice('stream/'.length)}*`))
      bytes += Number(await redis.send('MEMORY', ['USAGE', key]))
    expect(limits.keptFrames()[0]![1] / bytes).toBeWithin(1, ratio)
  }
  redis.close()
})

test.each([
  ['numbered', true],
  ['by their keys', false],
])(
  'a node hangs and a node dies in the middle of an answer, frames %s: every one once and in order',
  async (_how, hasNumber) => {
    const to = own()
    const tabs = await Promise.all(['1', '2', '3', '4'].map((user) => follow(to, STREAM_START, { user })))
    const [node] = kit.nodes
    let isHung = false
    let slowest = 0
    try {
      for (const n of numbers(1, 200)) {
        if (n === 50) isHung = process.kill(node!.pid, 'SIGSTOP')
        if (n === 60) isHung = !process.kill(node!.pid, 'SIGCONT')
        if (n === 120) void node!.kill()
        const startedAt = performance.now()
        const { body } = await say(to, n, { seq: hasNumber ? n : undefined })
        slowest = Math.max(slowest, performance.now() - startedAt)
        expect(offsets(body.published)).toEqual([n])
        await Bun.sleep(10)
      }
    } finally {
      if (isHung) process.kill(node!.pid, 'SIGCONT')
    }
    for (const { heard } of tabs) await until(() => heard.length >= 200, 'the whole answer')
    for (const { heard } of tabs) expect(heard).toEqual(numbers(1, 200))
    expect(tabs.some(({ breaks }) => breaks.length > 0)).toBe(true)
    expect(slowest).toBeLessThan(1500)
    await node!.start()
  },
)
