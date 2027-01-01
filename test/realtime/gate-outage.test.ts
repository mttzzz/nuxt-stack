import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { connect, createServer, type Socket } from 'node:net'

import { createGate } from '../../src/realtime/gate/gate.ts'
import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { readSettings } from '../../src/realtime/gate/settings.ts'
import type { Circle } from '../../src/realtime/protocol.ts'
import { ask, closeTabs, KEYS, openTab, REDIS, type Tab, until } from './gate-helpers.ts'

/* Something dies while a portal publishes: a node of Centrifugo, the gate, Redis. */

setDefaultTimeout(60_000)

/** Redis that can be taken away. */
async function detachableRedis() {
  const { hostname, port } = new URL(REDIS)
  const sockets = new Set<Socket>()
  let isGone = false
  const server = createServer((socket) => {
    if (isGone) {
      socket.destroy()
      return
    }
    const up = connect(Number(port), hostname)
    for (const [end, other] of [
      [socket, up],
      [up, socket],
    ] as const) {
      sockets.add(end)
      end.on('error', () => {})
      end.on('close', () => {
        sockets.delete(end)
        other.destroy()
      })
    }
    socket.pipe(up).pipe(socket)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address() as { port: number }
  return {
    url: `redis://127.0.0.1:${address.port}`,
    take() {
      isGone = true
      for (const socket of sockets) socket.destroy()
    },
    giveBack() {
      isGone = false
    },
    close: () => server.close(),
  }
}

let redis: Awaited<ReturnType<typeof detachableRedis>>
let kit: RealtimeKit
beforeAll(async () => {
  redis = await detachableRedis()
  kit = await startRealtime({ portals: KEYS, redis: redis.url })
})
afterAll(async () => {
  await kit?.stop()
  redis?.close()
})
afterEach(closeTabs)

const topics = ({ heard }: Tab): string[] => heard.map(({ frame }) => frame.t)

/** Publishes numbered messages one after another until told to stop; whatever is not written is said again with its key. */
function talk(circle: Circle, name: string) {
  const state = { isOn: true }
  let repeats = 0
  let slowest = 0
  const statuses = new Set<number>()
  const said: string[] = []
  const done = (async () => {
    for (let at = 0; state.isOn; at += 1) {
      const t = `${name}-${at}`
      for (;;) {
        const startedAt = performance.now()
        const answer = await ask(kit, 'publish', { messages: [{ to: [circle], frame: { t }, key: t }] }).catch(
          () => undefined,
        )
        slowest = Math.max(slowest, performance.now() - startedAt)
        if (answer !== undefined) statuses.add(answer.status)
        if (answer?.status === 200 && answer.body.published[0] !== false) break
        repeats += 1
        await Bun.sleep(20)
      }
      said.push(t)
      await Bun.sleep(10)
    }
  })()
  return {
    said,
    async stop() {
      state.isOn = false
      await done
      return { repeats, slowest, statuses: [...statuses] }
    },
  }
}

test('a killed node loses nothing: every tab hears every message once', async () => {
  const circle: Circle = 'group/killed'
  const tabs = await Promise.all(
    Array.from({ length: 10 }, (_, at) => openTab(kit, { user: `${at}`, circles: [circle] })),
  )
  const everybody = await openTab(kit, { user: 'all', circles: ['all'] })
  const speaker = talk(circle, 'k')
  await Bun.sleep(200)
  await kit.nodes[0]!.kill()
  await Bun.sleep(1000)
  await kit.nodes[0]!.start()
  await Bun.sleep(200)
  const { repeats, slowest } = await speaker.stop()
  expect(tabs.filter(({ breaks }) => breaks.length > 0).length).toBeGreaterThan(0)
  for (const tab of tabs) await until(() => tab.heard.length >= speaker.said.length, 'всё сказанное')
  for (const tab of tabs) expect(topics(tab)).toEqual(speaker.said)
  /* The gate itself went to the living node: the portal has not noticed. */
  expect(repeats).toBe(0)
  expect(slowest).toBeLessThan(700)
  /* Nor has its engine been away: nobody is told to read again. */
  await Bun.sleep(2200)
  expect(topics(everybody)).toEqual([])
})

test('a node that hangs costs one attempt, and nothing is written twice', async () => {
  const circle: Circle = 'group/hung'
  const [hung, living] = kit.nodes
  const tab = await openTab(kit, {
    user: '1',
    circles: [circle],
    transports: [{ transport: 'websocket', endpoint: `${living!.url.replace('http', 'ws')}/connection/websocket` }],
  })
  process.kill(hung!.pid, 'SIGSTOP')
  try {
    const startedAt = performance.now()
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, at) =>
        ask(kit, 'publish', { messages: [{ to: [circle], frame: { t: `h-${at}` }, key: `h-${at}` }] }),
      ),
    )
    expect(performance.now() - startedAt).toBeLessThan(2500)
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 200))
  } finally {
    process.kill(hung!.pid, 'SIGCONT')
  }
  await Bun.sleep(300)
  expect(topics(tab).toSorted()).toEqual(['h-0', 'h-1', 'h-2', 'h-3', 'h-4', 'h-5'])
})

test('the gate restarted under load answers every call or is silent, and a repeat puts all in place', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const tabs = await Promise.all(names.map((name) => openTab(kit, { user: '2', circles: [`group/${name}`] })))
  const speakers = names.map((name) => talk(`group/${name}`, name))
  await Bun.sleep(200)
  await kit.gateProcess.kill('SIGTERM')
  await kit.gateProcess.start()
  await Bun.sleep(200)
  for (const [at, speaker] of speakers.entries()) {
    const { statuses } = await speaker.stop()
    expect(statuses).toEqual([200])
    await until(() => tabs[at]!.heard.length >= speaker.said.length, 'всё сказанное')
    expect(topics(tabs[at]!)).toEqual(speaker.said)
  }
})

test('told to stop, the gate leaves the cluster first and still answers', async () => {
  const gone = kit.gateProcess.kill('SIGTERM')
  await until(async () => (await fetch(`${kit.gate}/health/ready`)).status === 503, 'не готов', 1000)
  const answer = await ask(kit, 'publish', { messages: [{ to: ['group/late'], frame: { t: 'late' } }] })
  expect(answer.status).toBe(200)
  await gone
  await kit.gateProcess.start()
})

describe('Redis was away and is back: a node hears of publications later than it takes them', () => {
  /** The second gate of the cluster, over the same nodes. */
  const another = () =>
    createGate(
      readSettings({
        GATE_CENTRIFUGO_URL: kit.api,
        GATE_CENTRIFUGO_KEY: kit.apiKey,
        GATE_TOKEN_SECRET: kit.tokenSecret,
        GATE_KEY_MY_APP: new Bun.CryptoHasher('sha256').update(KEYS['my-app']).digest('hex'),
      }),
    )
  const body = () => ({ messages: [{ to: ['group/back'], frame: { t: 'told' } }] })
  const isWritten = ({ published }: { published?: unknown[] }): boolean =>
    published !== undefined && published[0] !== false
  const resyncs = ({ heard }: Tab) => heard.filter(({ frame }) => frame.t === '@resync')

  test('a gate nobody has called meanwhile, asked only for its health, says nothing', async () => {
    const tab = await openTab(kit, { user: '1', circles: ['all'] })
    await kit.gateProcess.kill()
    await kit.gateProcess.start()
    redis.take()
    for (let at = 0; at < 6; at += 1) {
      await fetch(`${kit.gate}/health/ready`)
      await Bun.sleep(500)
    }
    redis.giveBack()
    await until(async () => isWritten((await ask(kit, 'publish', body())).body), 'снова пишется', 20_000)
    await Bun.sleep(3500)
    expect(resyncs(tab)).toEqual([])
  })

  test('everybody is told to read again, once by two gates, and the metric says so', async () => {
    const second = another()
    const sayBeside = async (): Promise<boolean> => {
      const answer = await second.answer(
        new Request('http://gate/v1/publish', {
          method: 'POST',
          headers: { authorization: `Bearer ${KEYS['my-app']}` },
          body: JSON.stringify(body()),
        }),
      )
      return isWritten((await answer.json()) as { published?: unknown[] })
    }
    const say = async (): Promise<boolean> => isWritten((await ask(kit, 'publish', body())).body)
    const tabs = await Promise.all(
      ['1', '2', '3', '4'].map((user) => openTab(kit, { user, circles: ['all', 'group/back'] })),
    )
    const beside = await openTab(kit, { user: '5', portal: 'other', circles: ['all'] })
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await Promise.all([say(), sayBeside()])).toEqual([true, true])
      redis.take()
      expect(await Promise.all([say(), sayBeside()])).toEqual([false, false])
      await Bun.sleep(3000)
      redis.giveBack()
      await until(say, 'снова пишется', 20_000)
      await until(sayBeside, 'снова пишется вторым', 20_000)
    } finally {
      log.mockRestore()
    }
    /* As the cluster asks each gate: an attempt that met an engine not quite up is made again at the next answer. */
    const ready = () => Promise.all([fetch(`${kit.gate}/health/ready`), second.isReady()])
    for (const tab of [...tabs, beside])
      await until(async () => (await ready()) && resyncs(tab).length > 0, 'просьба перечитать', 15_000)
    await Bun.sleep(2500)
    for (const tab of [...tabs, beside]) {
      expect(resyncs(tab).map(({ frame }) => frame)).toEqual([{ t: '@resync', within: expect.any(Number) }])
      expect((resyncs(tab)[0]!.frame as { within: number }).within).toBeWithin(1900, 3000)
    }
    const shown = `${await (await fetch(`${kit.gate}/metrics`)).text()}\n${await second.metrics()}`
    expect(shown).toMatch(/^realtime_resyncs_total\{portal="my-app",reason="engine"\} 1$/mu)
  })
})

test('without Redis it refuses in time and in one line of the log, and heals by itself', async () => {
  await openTab(kit, { user: 'secret-person', circles: ['group/r', 'user/secret-person'] })
  const isPresent = (user: string) => ask(kit, 'present', { user })
  expect((await isPresent('nobody')).body).toEqual({ isPresent: false })
  redis.take()
  const startedAt = performance.now()
  const say = () =>
    ask(kit, 'publish', { messages: [{ to: ['group/r'], frame: { t: 'secret-topic', d: 'secret-text' } }] })
  const first = await say()
  expect(performance.now() - startedAt).toBeLessThan(3000)
  expect(first.status === 503 || first.body.published[0] === false).toBe(true)
  for (let at = 0; at < 5; at += 1) await say()
  /* By now each node believes it is alone and answers for itself. */
  await Bun.sleep(8000)
  expect((await isPresent('nobody')).status).toBe(503)

  const lines = kit.gateProcess
    .output()
    .split('\n')
    .filter((line) => line.includes('Centrifugo'))
  expect(lines).toHaveLength(1)
  expect(kit.gateProcess.output()).not.toMatch(/secret|a{40}/u)
  const metrics = await fetch(`${kit.gate}/metrics`)
  expect(await metrics.text()).toMatch(/^realtime_gate_lost_total\{portal="my-app"\} [1-9]/mu)

  /* The gate stays in the cluster and says what is wrong. */
  expect((await fetch(`${kit.gate}/health/ready`)).status).toBe(200)
  expect(await (await fetch(`${kit.gate}/metrics`)).text()).toContain('realtime_gate_centrifugo_up 0\n')

  redis.giveBack()
  await until(
    async () => (await say()).body.published?.[0] !== false && (await say()).status === 200,
    'снова пишется',
    20_000,
  )
  await until(async () => (await ask(kit, 'present', { user: 'secret-person' })).body.isPresent, 'виден', 20_000)
})

/* The gate has not seen the failure: nobody called it meanwhile. */
test('through a failure of Redis `present` never says that a person with a tab is not there', async () => {
  const circles: Circle[] = ['user/there']
  await openTab(kit, { user: 'there', circles })
  const answers: unknown[] = []
  const watch = async (ms: number): Promise<void> => {
    const end = performance.now() + ms
    while (performance.now() < end) {
      const { status, body } = await ask(kit, 'present', { user: 'there' })
      answers.push(status === 503 ? 'unknown' : body.isPresent)
      await Bun.sleep(20)
    }
  }
  /* The nodes may still be finding each other after the failure of the test before: until then it is not known. */
  await until(async () => (await ask(kit, 'present', { user: 'there' })).body.isPresent, 'виден', 20_000)
  redis.take()
  await Bun.sleep(12_000)
  redis.giveBack()
  await watch(5000)
  expect(answers).not.toContain(false)
  expect(answers.at(-1)).toBe(true)
  expect((await ask(kit, 'present', { user: 'nobody' })).body).toEqual({ isPresent: false })
})
