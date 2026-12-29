import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { RedisClient } from 'bun'

import { CENTRIFUGO_CONFIG, centrifugoProgram, type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { createLimits } from '../../src/realtime/gate/limits.ts'
import { CIRCLE_KINDS, type Circle, MESSAGE_BYTES_MAX } from '../../src/realtime/protocol.ts'
import { ask, closeTabs, intruder, KEYS, openTab, type Portal, REDIS, until } from './gate-helpers.ts'

/* The real Centrifugo, two nodes over Redis behind one address, and the gate as a process of its own. */

setDefaultTimeout(60_000)

const NEXT_KEY = 'n'.repeat(40)
const position = { offset: expect.any(Number), epoch: expect.any(String) }

let kit: RealtimeKit
beforeAll(async () => {
  kit = await startRealtime({
    portals: { ...KEYS, 'my-app': [KEYS['my-app'], NEXT_KEY], third: 'c'.repeat(40) },
    pairs: ['my-app>other'],
    redis: REDIS,
  })
})
afterAll(() => kit?.stop())
afterEach(closeTabs)

/** A circle nobody else in this file uses. */
const own = (kind: 'user' | 'group' | 'item' | 'session'): Circle => `${kind}/${crypto.randomUUID()}`
const tell = (to: Circle, t: string, rest: object = {}, portal?: Portal) =>
  ask(kit, 'publish', { messages: [{ to: [to], frame: { t }, ...rest }] }, { portal })
const topics = ({ heard }: { heard: { frame: { t: string } }[] }): string[] => heard.map(({ frame }) => frame.t)

test('the settings of Centrifugo are accepted by the program itself, and every kind of circle is in them', async () => {
  const check = Bun.spawn([await centrifugoProgram(), 'checkconfig', '--strict', '-c', CENTRIFUGO_CONFIG], {
    env: {},
    stderr: 'pipe',
  })
  expect(await Bun.readableStreamToText(check.stderr)).toBe('')
  expect(await check.exited).toBe(0)
  const { channel } = await Bun.file(CENTRIFUGO_CONFIG).json()
  const names = channel.namespaces.map(({ name }: { name: string }) => name)
  expect(names.toSorted()).toEqual([...CIRCLE_KINDS, 'visit'].toSorted())
})

describe('areas', () => {
  test('one circle of two portals is two channels', async () => {
    const circle = own('group')
    const [mine, others] = await Promise.all([
      openTab(kit, { user: '1', circles: ['all', circle] }),
      openTab(kit, { user: '1', circles: ['all', circle], portal: 'other' }),
    ])
    expect(await tell(circle, 'mine')).toEqual({ status: 200, body: { published: [position] } })
    await tell('all', 'mine-all')
    await tell(circle, 'theirs', {}, 'other')
    await tell('all', 'theirs-all', {}, 'other')
    await until(() => mine.heard.length > 1 && others.heard.length > 1, 'по два кадра')
    await Bun.sleep(100)
    expect(topics(mine)).toEqual(['mine', 'mine-all'])
    expect(topics(others)).toEqual(['theirs', 'theirs-all'])
  })

  /* `other` has no pair: no spelling of a circle, of a person or of a portal gets it out of its area. */
  test.each([
    'user/my-app.1',
    'user/../my-app.1',
    'user/my-app.1#',
    'user:my-app.1',
    'user/1,my-app.1',
    'group/x\nuser:my-app.1',
    'visit/my-app.1',
    'USER/my-app.1',
    'all:my-app',
    'all/my-app',
    'user/',
    '',
  ])('«%s» does not lead to a neighbour', async (spelling) => {
    const victim = await openTab(kit, { user: '1', circles: ['all', 'user/1'] })
    const from = { portal: 'other' as const }
    const before = await ask(kit, 'positions', { circles: ['user/1', 'all'] })
    const person = spelling.replace(/^user[/:]/u, '')
    await ask(kit, 'publish', { messages: [{ to: [spelling], frame: { t: 'alien' } }] }, from)
    await ask(kit, 'disconnect', { user: person }, from)
    await ask(kit, 'move', { user: person, join: [], leave: ['all', 'user/1'] }, from)
    const seen = await ask(kit, 'present', { user: person }, from)
    expect(seen.body.isPresent).not.toBe(true)
    const known = await ask(kit, 'positions', { circles: [spelling] }, from)
    const mine = Object.values(before.body.positions).map((each) => each?.epoch)
    for (const each of Object.values(known.body.positions ?? {})) expect(mine).not.toContain(each?.epoch)

    await tell('user/1', 'after')
    await until(() => victim.heard.length > 0, 'свой кадр')
    expect(topics(victim)).toEqual(['after'])
    expect(victim.breaks).toEqual([])
  })

  test('a pair opens one direction, for publishing alone', async () => {
    const circle = own('group')
    const there = await openTab(kit, { user: '2', circles: [circle], portal: 'other' })
    expect((await tell(circle, 'hello', { portal: 'other' })).status).toBe(200)
    await until(() => there.heard.length > 0, 'кадр соседа')
    expect(await tell(circle, 'back', { portal: 'my-app' }, 'other')).toEqual({
      status: 403,
      body: { message: 'В этот портал отсюда писать нельзя' } as never,
    })
    /* The same words for a portal that does not exist: the gate does not tell who is there. */
    const unknown = await tell(circle, 'x', { portal: 'nobody' })
    expect(unknown).toEqual(await tell(circle, 'x', { portal: 'third' }))
  })

  test('with a pair the keys of two portals do not meet in one channel', async () => {
    const circle = own('group')
    const there = await openTab(kit, { user: '3', circles: [circle], portal: 'other' })
    await tell(circle, 'from-my-app', { portal: 'other', key: 'same' })
    await tell(circle, 'from-other', { key: 'same' }, 'other')
    await until(() => there.heard.length > 1, 'оба кадра')
  })
})

describe('publishing', () => {
  test('a repeat with the same key is written once and answers with the same position', async () => {
    const circle = own('group')
    const tab = await openTab(kit, { user: '4', circles: [circle] })
    const [first, second] = await Promise.all([
      tell(circle, 'once', { key: 'change-7' }),
      tell(circle, 'once', { key: 'change-7' }),
    ])
    const third = await tell(circle, 'once', { key: 'change-7' })
    expect(second.body).toEqual(first.body)
    expect(third.body).toEqual(first.body)
    await tell(circle, 'next')
    await until(() => topics(tab).includes('next'), 'следующий кадр')
    expect(topics(tab)).toEqual(['once', 'next'])
  })

  test('a circle without history: written once by its key, and no position to go back to', async () => {
    const circle = own('item')
    const { body } = await ask(kit, 'itemToken', { user: '8', circle, seconds: 60 })
    const tab = await openTab(kit, { user: '8', circles: [] })
    const heard: unknown[] = []
    const item = tab.client.newSubscription(body.channel, { token: body.token })
    item.on('publication', ({ data }) => heard.push(data))
    item.subscribe()
    await item.ready(5000)
    for (let at = 0; at < 2; at += 1) {
      const answer = await tell(circle, 'step', { key: 'step-1' })
      expect(answer.body).toEqual({ published: [{ offset: 0, epoch: '' }] })
    }
    await tell(circle, 'last')
    await until(() => heard.length > 1, 'оба кадра')
    expect(heard).toEqual([expect.objectContaining({ t: 'step' }), expect.objectContaining({ t: 'last' })])
    expect((await ask(kit, 'positions', { circles: [circle] })).body).toEqual({ positions: {} })
  })

  test('the frame says how many connections hear it, over both nodes', async () => {
    const circle = own('group')
    const listeners = await Promise.all(
      Array.from({ length: 6 }, (_, at) => openTab(kit, { user: `n${at}`, circles: [circle, `user/n${at}`] })),
    )
    /* A count may be five seconds old. */
    await until(
      async () => {
        await tell(circle, 'claims')
        const frame = listeners[0]!.heard.at(-1)?.frame
        return frame?.t === 'claims' && frame.n === 6
      },
      'n = 6',
      15_000,
    )
    await ask(kit, 'publish', {
      messages: [{ to: [circle, 'user/n0'], frame: { t: 'two', d: { ids: ['1'] }, n: 99 } }],
    })
    await until(() => topics(listeners[0]!).filter((t) => t === 'two').length === 2, 'два круга')
    expect(listeners[0]!.heard.at(-1)!.frame).toEqual({ t: 'two', d: { ids: ['1'] }, n: 7 })
  })
})

describe('the person', () => {
  test('is present while a tab is open, a visit does not count', async () => {
    const user = crypto.randomUUID()
    const isPresent = async (): Promise<boolean> => (await ask(kit, 'present', { user })).body.isPresent
    expect(await isPresent()).toBe(false)
    const visit = await openTab(kit, { user, circles: [`user/${user}`], isVisit: true })
    await Bun.sleep(1100)
    expect(await isPresent()).toBe(false)
    const tab = await openTab(kit, { user, circles: [`user/${user}`] })
    await until(isPresent, 'вкладка видна', 3000)
    tab.client.disconnect()
    await until(async () => !(await isPresent()), 'вкладки нет', 3000)
    expect(visit.client.state).toBe('connected' as never)
  })

  test('disconnected, comes back with a new pass and its new circles', async () => {
    const user = crypto.randomUUID()
    const [before, after] = [own('group'), own('group')]
    const circles = [before]
    const tab = await openTab(kit, { user, circles })
    circles[0] = after
    expect(await ask(kit, 'disconnect', { user })).toEqual({ status: 200, body: { ok: true } })
    await until(() => tab.passes() === 2 && tab.client.state === ('connected' as never), 'новый пропуск')
    expect(tab.breaks).toEqual([3014])
    await tell(before, 'former')
    await tell(after, 'new')
    await until(() => tab.heard.length > 0, 'кадр нового круга')
    expect(topics(tab)).toEqual(['new'])
  })

  test('disconnected while the tab was away: it finds the word to drop its pass when it comes back', async () => {
    const user = crypto.randomUUID()
    const tab = await openTab(kit, { user, circles: [`user/${user}`] })
    tab.client.disconnect()
    expect(await ask(kit, 'disconnect', { user })).toEqual({ status: 200, body: { ok: true } })
    tab.client.connect()
    await until(() => tab.heard.length > 0, 'слово о пропуске')
    expect(topics(tab)).toEqual(['@pass'])
  })

  test('disconnected with the tab open: the word comes before the break, for whoever keeps the pass', async () => {
    const user = crypto.randomUUID()
    const tab = await openTab(kit, { user, circles: [`user/${user}`] })
    let heardAtBreak: string[] | undefined
    tab.client.on('connecting', () => (heardAtBreak = topics(tab)))
    await ask(kit, 'disconnect', { user })
    await until(() => tab.passes() === 2 && tab.client.state === ('connected' as never), 'новый пропуск')
    expect(heardAtBreak).toEqual(['@pass'])
  })

  test('a pass says where the person stands, and whether his rights may have changed since they were read', async () => {
    const user = crypto.randomUUID()
    const circle = `user/${user}` as const
    const pass = async (when: object) => {
      const { status, body } = await ask(kit, 'token', { user, circles: [circle], seconds: 60, ...when })
      expect([status, typeof body.token]).toEqual([200, 'string'])
      return { at: body.at, isStale: body.isStale }
    }
    /* A portal of a former version asks nothing and is told nothing. */
    expect(await pass({})).toEqual({ at: undefined, isStale: undefined })
    const clean = await pass({ readMs: 10 })
    expect(clean).toEqual({ at: { offset: 0, epoch: expect.any(String) }, isStale: undefined })

    await tell(circle, 'other')
    expect(await pass({ readMs: 10 })).toMatchObject({ at: { offset: 1 }, isStale: undefined })
    await ask(kit, 'disconnect', { user })
    await tell(circle, 'other')
    const { at } = await pass({ readMs: 10 })
    expect(at).toEqual({ offset: 3, epoch: clean.at!.epoch })
    expect((await pass({ readMs: 10 })).isStale).toBe(true)
    expect((await pass({ since: clean.at })).isStale).toBe(true)
    expect((await pass({ since: at })).isStale).toBeUndefined()
    expect((await pass({ since: { ...at, epoch: 'other' } })).isStale).toBe(true)
  })

  test('moved between circles without a break, on every node, and told to drop the pass', async () => {
    const user = crypto.randomUUID()
    const [before, after] = [own('group'), own('group')]
    const two = await Promise.all([0, 1].map(() => openTab(kit, { user, circles: [`user/${user}`, before] })))
    expect(await ask(kit, 'move', { user, join: [after], leave: [before] })).toEqual({
      status: 200,
      body: { ok: true },
    })
    await tell(before, 'former')
    await tell(after, 'new')
    for (const tab of two) {
      await until(() => tab.heard.length > 1, 'кадр нового круга')
      expect(topics(tab)).toEqual(['@pass', 'new'])
      expect(tab.breaks).toEqual([])
      expect(tab.passes()).toBe(1)
    }
  })
})

describe('a tab by itself', () => {
  const pass = async (body: object, portal?: Portal): Promise<string> =>
    (await ask(kit, 'token', { user: '5', circles: ['user/5'], seconds: 60, ...body }, { portal })).body.token

  test('joins an `item` by its pass alone: this record, this person, not from a connection pass', async () => {
    const { body } = await ask(kit, 'itemToken', { user: '5', circle: 'item/claim/17', seconds: 60 })
    expect(body.channel).toBe('item:my-app.claim/17')
    const alien = await ask(kit, 'itemToken', { user: '6', circle: 'item/claim/17', seconds: 60 })
    const token = await pass({})
    const tab = await intruder(kit, token)
    const channel = body.channel
    expect(await tab.send({ subscribe: { channel, token: alien.body.token } })).toBe(3500)
    const again = await intruder(kit, token)
    expect(await again.send({ subscribe: { channel, token } })).toBe(103)
    const third = await intruder(kit, token)
    expect(await third.send({ subscribe: { channel: 'item:my-app.claim/18', token: body.token } })).toBe(3500)
    const good = await intruder(kit, token)
    expect(await good.send({ subscribe: { channel, token: body.token } })).toBe(0)
    /* Joined, and still nothing but hearing. */
    expect(await good.send({ publish: { channel, data: { t: 'forged' } } })).toBe(103)
    expect(await good.send({ history: { channel, limit: 10 } })).toBe(108)
    expect(await good.send({ presence: { channel } })).toBe(108)
    for (const each of [tab, again, third, good]) each.close()
  })

  test.each([
    'all:my-app',
    'all:other',
    'user:my-app.5',
    'user:my-app.6',
    'group:my-app.x',
    'item:my-app.1',
    'visit:my-app.6',
    'user:#my-app.5',
    '$x',
    'x',
  ])('without a pass gets nothing of «%s»', async (channel) => {
    const tab = await intruder(kit, await pass({}))
    expect(tab.connected).toBe(0)
    const codes: number[] = []
    for (const command of [
      { subscribe: { channel, recoverable: true, positioned: true } },
      { publish: { channel, data: { t: 'forged' } } },
      { history: { channel, limit: 10 } },
      { presence: { channel } },
      { presence_stats: { channel } },
    ]) {
      codes.push(await tab.send(command))
    }
    /* Denied, joined already by the pass of the connection, switched off. */
    expect(codes.filter((code) => ![103, 105, 108].includes(code))).toEqual([])
    tab.close()
  })

  test('does not connect without a pass, with a forged one, with one for somebody else to check', async () => {
    const good = await pass({})
    const [head, body] = good.split('.') as [string, string]
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString())
    const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
    expect((await intruder(kit, '')).connected).not.toBe(0)
    expect(
      (await intruder(kit, `${head}.${encode({ ...claims, sub: 'my-app.6' })}.${good.split('.')[2]!}`)).connected,
    ).toBe(3500)
    expect((await intruder(kit, `${encode({ alg: 'none', typ: 'JWT' })}.${body}.`)).connected).toBe(3500)
    expect((await intruder(kit, good)).connected).toBe(0)

    /* Signed with the right secret, but not as a pass of the gate. */
    const signed = (other: object): string => {
      const text = `${head}.${encode({ ...claims, ...other })}`
      return `${text}.${new Bun.CryptoHasher('sha256', kit.tokenSecret).update(text).digest('base64url')}`
    }
    expect((await intruder(kit, signed({}))).connected).toBe(0)
    expect((await intruder(kit, signed({ aud: 'portal' }))).connected).toBe(3500)
    expect((await intruder(kit, signed({ iss: 'portal' }))).connected).toBe(3500)
    expect((await intruder(kit, signed({ sub: '' }))).connected).not.toBe(0)
    expect((await intruder(kit, signed({ exp: 1 }))).connected).toBe(109)
  })
})

test('a bulk reaches whoever has a record of the kind open, on either node, and nobody else', async () => {
  const kind = crypto.randomUUID()
  const [north, south, other] = await Promise.all(
    ['1', '2', '3'].map((user) => openTab(kit, { user, circles: ['all'] })),
  )
  const openItem = async (tab: typeof north, user: string, circle: Circle): Promise<string[]> => {
    const { body } = await ask(kit, 'itemToken', { user, circle, seconds: 60 })
    const topicsHeard: string[] = []
    const subscription = tab!.client.newSubscription(body.channel, { token: body.token })
    subscription.on('publication', ({ data }) => topicsHeard.push(data.t))
    subscription.subscribe()
    await subscription.ready(5000)
    return topicsHeard
  }
  const heard = await Promise.all([
    openItem(north, '1', `item/${kind}/1`),
    openItem(south, '2', `item/${kind}/2`),
    openItem(other, '3', `item/${kind}-more/1`),
  ])
  const { status, body } = await tell(`item/${kind}/*`, 'bulk')
  expect([status, body.published]).toEqual([200, [position]])
  await until(() => heard[0].length + heard[1].length === 2, 'both')
  await Bun.sleep(200)
  expect(heard).toEqual([['bulk'], ['bulk'], []])
  expect(topics(north!)).toEqual([])
})

test('without a socket: a command comes to the node that does not hold the stream', async () => {
  const [holder, other] = kit.nodes
  const circle = own('group')
  const { body } = await ask(kit, 'itemToken', { user: '7', circle: 'item/7', seconds: 60 })
  const tab = await openTab(kit, {
    user: '7',
    circles: [circle],
    transports: [{ transport: 'http_stream', endpoint: `${holder!.url}/connection/http_stream` }],
    options: { emulationEndpoint: `${other!.url}/connection/emulation` },
  })
  const item = tab.client.newSubscription(body.channel, { token: body.token })
  item.subscribe()
  await item.ready(5000)
  await tell(circle, 'over-http')
  await until(() => tab.heard.length === 1, 'кадр без сокета')
})

test('a portal in a loop has its share and no more, and the neighbour does not notice', async () => {
  const flood = Bun.spawn([process.execPath, join(import.meta.dir, 'gate-flood.ts'), kit.gate, 'c'.repeat(40)])
  await Bun.sleep(300)
  const startedAt = performance.now()
  const times: number[] = []
  while (performance.now() - startedAt < 2000) {
    const from = performance.now()
    expect((await tell('user/1', 'calm')).status).toBe(200)
    times.push(performance.now() - from)
    await Bun.sleep(5)
  }
  flood.kill('SIGTERM')
  const { 200: passed = 0, 429: refused = 0 } = await new Response(flood.stdout).json()
  /* 5,000 publications at once and 1,000 a second, a hundred in a call. */
  expect(passed).toBeGreaterThan(50)
  expect(passed).toBeLessThan(100)
  expect(refused).toBeGreaterThan(passed)
  expect(times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!).toBeLessThan(8)
})

test('Valkey keeps what the gate counts', async () => {
  const redis = new RedisClient(REDIS)
  /* As in the cluster. */
  await redis.send('CONFIG', ['SET', 'stream-node-max-bytes', '1024'])
  const [one, busy] = [crypto.randomUUID(), crypto.randomUUID()]
  const frame = { t: 'claims', d: { ids: [crypto.randomUUID()] } }
  const payload = JSON.stringify(frame).length
  /* As every message of a portal does, it has a key. */
  await ask(kit, 'publish', { messages: [{ to: [`group/${one}`], frame, key: crypto.randomUUID() }] })
  for (let at = 0; at < 3; at += 1) {
    await ask(kit, 'publish', { messages: Array.from({ length: 50 }, () => ({ to: [`group/${busy}`], frame })) })
  }
  for (const [name, count] of [
    [one, 1],
    [busy, 150],
  ] as const) {
    let bytes = 0
    for (const key of await redis.keys(`*group:my-app.${name}*`))
      bytes += Number(await redis.send('MEMORY', ['USAGE', key]))
    const limits = createLimits()
    limits.keep(
      'my-app',
      Array.from({ length: count }, () => ({ channel: name, payload, hasHistory: true, hasKey: count === 1 })),
    )
    /* Never less than there is, and not much more. */
    expect(limits.kept().get('my-app')! / bytes).toBeWithin(1, 1.5)
  }
  redis.close()
})

/* The requests and the answers of the page "Without the package" in `docs/realtime-gate.md`, letter by letter: when this test has
   to be changed, so has the page. */
test('a caller in another language: bare requests and answers', async () => {
  const post = async (call: string, body: string): Promise<string> => {
    const response = await fetch(`${kit.gate}/v1/${call}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEYS['my-app']}`, 'content-type': 'application/json' },
      body,
    })
    return `${response.status} ${await response.text()}`
  }
  expect(
    await post(
      'publish',
      '{"messages":[{"to":["user/bare-17","group/bare"],"frame":{"t":"orders","d":{"ids":["42"]}},"key":"order-42-paid"}]}',
    ),
  ).toMatch(/^200 \{"published":\[\{"offset":1,"epoch":"\w+"\}\]\}$/u)
  expect(await post('token', '{"user":"bare-17","circles":["all","user/bare-17","group/bare"],"seconds":600}')).toMatch(
    /^200 \{"token":"[\w-]+\.[\w-]+\.[\w-]+"\}$/u,
  )
  expect(await post('present', '{"user":"bare-17"}')).toBe('200 {"isPresent":false}')
  expect(await post('disconnect', '{"user":"bare-17"}')).toBe('200 {"ok":true}')
  expect(await post('disconnect', '{"user":17}')).toBe('422 {"message":"user: нужен id человека, строкой"}')
})

describe('refusals', () => {
  const frame = { t: 'x' }
  test.each<[status: number, what: string, call: string, body: unknown, key?: string]>([
    [401, 'a key nobody has', 'token', {}, 'z'.repeat(40)],
    [401, 'no key', 'token', {}, ''],
    [404, 'an unknown call', 'constructor', {}],
    [403, 'a portal without a pair', 'publish', { messages: [{ to: ['all'], frame, portal: 'third' }] }],
    [413, 'too many messages', 'publish', { messages: Array.from({ length: 101 }, () => ({ to: ['all'], frame })) }],
    [
      413,
      'a long message',
      'publish',
      { messages: [{ to: ['all'], frame: { t: 'x', d: 'ж'.repeat(MESSAGE_BYTES_MAX / 2) } }] },
    ],
    [
      413,
      'too many circles',
      'publish',
      { messages: [{ to: Array.from({ length: 1001 }, (_, i) => `user/${i}`), frame }] },
    ],
    [413, 'a long body', 'publish', { messages: [], pad: 'x'.repeat(1024 * 1024) }],
    [
      413,
      'too many circles in a pass',
      'token',
      { user: '1', seconds: 9, circles: Array.from({ length: 201 }, (_, i) => `group/${i}`) },
    ],
    [422, 'a circle that is not one', 'publish', { messages: [{ to: ['everybody'], frame }] }],
    [
      422,
      'data for whoever has a record open',
      'publish',
      { messages: [{ to: ['item/a/*'], frame: { t: 'x', d: {} } }] },
    ],
    [422, 'every record of every kind', 'publish', { messages: [{ to: ['item/*'], frame }] }],
    [422, 'a pass for every record', 'itemToken', { user: '1', circle: 'item/a/*', seconds: 60 }],
    [422, 'the same in a pass', 'token', { user: '1', circles: ['item/a/*'], seconds: 60 }],
    [422, 'no circle', 'publish', { messages: [{ to: [], frame }] }],
    [422, 'a topic of the package', 'publish', { messages: [{ to: ['all'], frame: { t: '@other' } }] }],
    [422, 'no frame', 'publish', { messages: [{ to: ['all'] }] }],
    [422, 'an empty key', 'publish', { messages: [{ to: ['all'], frame, key: '' }] }],
    [422, 'a list instead of an object', 'publish', []],
    [422, 'not JSON', 'publish', undefined],
    [422, 'a person by number', 'token', { user: 17, circles: [], seconds: 60 }],
    [422, 'nobody', 'disconnect', { user: '' }],
    [422, 'rights read in the future', 'token', { user: '1', circles: [], seconds: 60, readMs: -1 }],
    [422, 'rights read nowhere', 'token', { user: '1', circles: [], seconds: 60, since: 5 }],
    [422, 'an endless pass', 'token', { user: '1', circles: [], seconds: 1e9 }],
    [422, 'an `item` in a pass for a connection', 'token', { user: '1', circles: ['item/1'], seconds: 60 }],
    [422, 'a pass of a record for a group', 'itemToken', { user: '1', circle: 'group/1', seconds: 60 }],
    [422, 'an `item` joined by the server', 'move', { user: '1', join: ['item/1'], leave: [] }],
  ])('%d: %s', async (status, _what, call, body, key = KEYS['my-app']) => {
    const response = await fetch(`${kit.gate}/v1/${call}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify(body) ?? '{',
    })
    expect(response.status).toBe(status)
    const { message } = await response.json()
    expect(message).toMatch(/[а-я]{3}/u)
  })

  test('both keys of a portal fit while they are being changed', async () => {
    const body = { user: '1', circles: [], seconds: 60 }
    expect((await ask(kit, 'token', body)).status).toBe(200)
    expect((await ask(kit, 'token', body, { key: NEXT_KEY })).status).toBe(200)
  })

  test('are counted by portal and reason', async () => {
    const response = await fetch(`${kit.gate}/metrics`)
    const text = await response.text()
    expect(text).toMatch(/^realtime_gate_refused_total\{portal="",reason="key"\} [1-9]/mu)
    expect(text).toMatch(/^realtime_gate_refused_total\{portal="my-app",reason="shape"\} [1-9]/mu)
    expect(text).toMatch(/^realtime_gate_published_total\{portal="other",kind="\w+",topic="\w+"\} [1-9]/mu)
  })
})
