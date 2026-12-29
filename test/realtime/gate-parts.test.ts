import { afterEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createGate } from '../../src/realtime/gate/gate.ts'
import { createLimits } from '../../src/realtime/gate/limits.ts'
import { readSettings } from '../../src/realtime/gate/settings.ts'

const hash = (key: string): string => new Bun.CryptoHasher('sha256').update(key).digest('hex')
const env = {
  GATE_CENTRIFUGO_URL: 'http://centrifugo:9000',
  GATE_CENTRIFUGO_KEY: 'c'.repeat(32),
  GATE_TOKEN_SECRET: 't'.repeat(32),
  GATE_KEY_MY_APP: `${hash('one')},${hash('two')}`,
  GATE_KEY_OTHER: hash('three'),
}

describe('settings', () => {
  test('two keys of a portal, pairs, the default port', () => {
    const { keys, pairs, port } = readSettings({ ...env, GATE_PAIRS: 'my-app>other' })
    expect([...keys].map(([name, own]) => [name, own.length])).toEqual([
      ['my-app', 2],
      ['other', 1],
    ])
    expect(pairs.has('my-app>other')).toBe(true)
    expect(port).toBe(3000)
  })

  test.each<[what: string, wrong: Record<string, string | undefined>, name: string]>([
    ['the key itself instead of its hash', { GATE_KEY_OTHER: 'k'.repeat(40) }, 'GATE_KEY_OTHER'],
    ['three keys', { GATE_KEY_OTHER: [1, 2, 3].map((at) => hash(`${at}`)).join() }, 'GATE_KEY_OTHER'],
    ['no key', { GATE_KEY_OTHER: '' }, 'GATE_KEY_OTHER'],
    ['one key for two portals', { GATE_KEY_OTHER: hash('two') }, 'GATE_KEY_OTHER'],
    ['a pair with a portal that is not there', { GATE_PAIRS: 'my-app>othr' }, 'GATE_PAIRS'],
    ['a limit of a portal that is not there', { GATE_LIMITS: 'othr:rate=10' }, 'GATE_LIMITS'],
    ['an unknown limit', { GATE_LIMITS: 'other:size=10' }, 'GATE_LIMITS'],
    ['a share above that of all', { GATE_LIMITS: 'other:kept=41' }, 'GATE_LIMITS'],
    ['streams of a portal that is not there', { GATE_STREAMS: 'othr:16' }, 'GATE_STREAMS'],
    ['streams without a share', { GATE_STREAMS: 'other' }, 'GATE_STREAMS'],
    ['no nodes', { GATE_CENTRIFUGO_NODES: '0' }, 'GATE_CENTRIFUGO_NODES'],
    ['a short secret', { GATE_TOKEN_SECRET: 'short-secret' }, 'GATE_TOKEN_SECRET'],
    ['no key of Centrifugo', { GATE_CENTRIFUGO_KEY: undefined }, 'GATE_CENTRIFUGO_KEY'],
    ['no address', { GATE_CENTRIFUGO_URL: 'centrifugo' }, 'GATE_CENTRIFUGO_URL'],
  ])('%s stops the start, and the words do not hold a secret', (_what, wrong, name) => {
    let message = ''
    try {
      readSettings({ ...env, ...wrong })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toStartWith(name)
    for (const value of Object.values(wrong)) {
      if (/KEY|SECRET/u.test(name) && value !== undefined && value !== '') expect(message).not.toContain(value)
    }
  })
})

describe('what Valkey has to keep', () => {
  afterEach(() => {
    setSystemTime()
  })
  const messages = (count: number, rest: object = {}) =>
    Array.from({ length: count }, (_, at) => ({
      channel: `user:my-app.${at}`,
      payload: 100,
      hasHistory: true,
      hasKey: false,
      ...rest,
    }))

  test('a portal over its share is refused, its neighbour is not, and after five minutes it may again', () => {
    setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const limits = createLimits()
    /* 1.7 KB for a channel with one message: 5,000 of them are the 8 MiB of the ten that a bulk may take. */
    expect(limits.keep('my-app', messages(4800))).toBe(true)
    expect(limits.keep('my-app', messages(8000))).toBe(false)
    expect(limits.keep('other', messages(4800))).toBe(true)
    setSystemTime(new Date('2026-01-01T00:05:01Z'))
    expect(limits.keep('my-app', messages(4800))).toBe(true)
    expect(limits.kept().get('other')).toBe(0)
  })

  test('one busy channel never fills the share: its history is a hundred messages', () => {
    const limits = createLimits()
    for (let at = 0; at < 20_000; at += 1) {
      expect(limits.keep('my-app', messages(1))).toBe(true)
    }
    expect(limits.kept().get('my-app')).toBeLessThan(25_000)
  })

  test('without history nothing but the key is kept', () => {
    const limits = createLimits()
    expect(limits.keep('my-app', messages(10_000, { hasHistory: false }))).toBe(true)
    expect(limits.kept().get('my-app') ?? 0).toBe(0)
    limits.keep('my-app', messages(1000, { hasHistory: false, hasKey: true }))
    expect(limits.kept().get('my-app')).toBe(200_000)
  })

  test('a portal named in the settings has limits of its own', () => {
    const { limits: special } = readSettings({ ...env, GATE_LIMITS: 'my-app:rate=10 my-app:kept=1 other:kept=20' })
    const limits = createLimits(special)
    expect(limits.keep('my-app', messages(1000))).toBe(false)
    expect(limits.keep('other', messages(10_000))).toBe(true)
    expect(limits.keep('third', messages(10_000))).toBe(false)
    for (const portal of ['my-app', 'other']) expect(limits.take(portal, 'publish', 60)).toBe(true)
    expect(limits.take('my-app', 'publish', 1)).toBe(false)
    expect(limits.take('my-app', 'people', 1)).toBe(true)
    expect(limits.take('other', 'publish', 1)).toBe(true)
  })

  test('all together have a limit too', () => {
    const limits = createLimits()
    const answers = ['a', 'b', 'c', 'd', 'e'].map((portal) => limits.keep(portal, messages(4800)))
    expect(answers).toEqual([true, true, true, true, false])
  })
})

describe('what Valkey has to keep of streams', () => {
  afterEach(() => {
    setSystemTime()
  })
  const MIB = 1024 * 1024
  const start = (mib: number) => {
    const { streams, limits: special } = readSettings({ ...env, GATE_STREAMS: `my-app:${String(mib)}` })
    const limits = createLimits(special, streams)
    const last = new Map<string, number>()
    return {
      limits,
      /** The next frame of the stream. */
      say(name: string, payload: number, hasKey = true) {
        const offset = (last.get(name) ?? 0) + 1
        last.set(name, offset)
        return limits.keepFrame('my-app', name, { offset, epoch: 'e' }, { payload, hasKey })
      },
      kept: () => limits.keptFrames()[0]![1],
    }
  }

  /* Its keys live for five minutes, its frames for ten. */
  test('five hundred frames of a stream, each for what it is, and nothing of it ten minutes after the last', () => {
    setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { say, kept } = start(16)
    for (let at = 0; at < 3000; at += 1) expect(say('a', 600)).toEqual([])
    /* 0.3 MB of text and 3,000 keys. */
    expect(kept()).toBeWithin(500 * 600 + 3000 * 200, 1.3 * (500 * 600 + 3000 * 200))
    setSystemTime(new Date('2026-01-01T00:05:11Z'))
    expect(kept()).toBeWithin(500 * 600, 1.4 * 500 * 600)
    /* Its numbers stay for an hour. */
    setSystemTime(new Date('2026-01-01T00:10:01Z'))
    expect(kept()).toBe(240)
    setSystemTime(new Date('2026-01-01T01:00:01Z'))
    expect(kept()).toBe(0)
  })

  test('four answers at once and thirty that are over, of 0.3 MB each, have room in 16 MiB', () => {
    const { say } = start(16)
    const given = new Set<string>()
    for (let at = 0; at < 34; at += 1) {
      for (let frame = 0; frame < 160; frame += 1) for (const name of say(String(at), 1900) ?? []) given.add(name)
    }
    expect([...given]).toEqual([])
  })

  test('no room: the one that has been silent longest gives its history up, and one that is too long its own', () => {
    const { say, kept } = start(2)
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) expect(say(name, 200_000)).toEqual([])
    say('a', 200_000)
    const given: string[] = []
    for (let at = 0; at < 5; at += 1) given.push(...say('h', 200_000)!)
    expect(given).toEqual(['b', 'c', 'd', 'e', 'h'])
    expect(kept()).toBeLessThanOrEqual(2 * MIB)
  })

  test('a hundred long answers at once: with numbers they take what their histories take, without them they are stopped', () => {
    const { say, kept, limits } = start(16)
    for (let at = 0; at < 100; at += 1) for (let frame = 0; frame < 3000; frame += 1) say(String(at), 100, false)
    expect(kept()).toBeWithin(100 * 500 * 100, 16 * MIB)
    expect(limits.hasRoomForKeys('my-app')).toBe(true)
    let count = 0
    while (limits.hasRoomForKeys('my-app')) count += say('a', 100) ? 1 : 0
    /* Four at once, ten frames a second each, for five minutes. */
    expect(count).toBeGreaterThan(4 * 10 * 300)
    expect(kept()).toBeLessThanOrEqual(16 * MIB)
  })

  test('a frame costs the same however many streams there are, and those whose histories were given up', () => {
    const { say } = start(16)
    const startedAt = performance.now()
    for (let at = 0; at < 17_000; at += 1) say(`n${String(at)}`, 3_000, false)
    /* 0.03 ms each; a walk over all of them was 40 ms. */
    expect(performance.now() - startedAt).toBeLessThan(1_000)
  })

  test('a frame said again is counted once', () => {
    const { limits, kept } = start(2)
    const place = { offset: 1, epoch: 'e' }
    expect(limits.keepFrame('my-app', 'a', place, { payload: 1000, hasKey: true })).toEqual([])
    const once = kept()
    expect(limits.keepFrame('my-app', 'a', place, { payload: 1000, hasKey: true })).toBeUndefined()
    expect(kept()).toBe(once)
    /* Valkey was emptied, and the stream begins anew. */
    expect(limits.keepFrame('my-app', 'a', { offset: 1, epoch: 'f' }, { payload: 1000, hasKey: true })).toEqual([])
  })

  test('the frames of a hundred answers at once leave the marks of the portal their rate', () => {
    const limits = createLimits(new Map([['my-app', { rate: 10 }]]))
    while (limits.take('my-app', 'stream', 10));
    expect(limits.take('my-app', 'publish', 1)).toBe(true)
  })
})

test('a pass waits for a Centrifugo that is silent no longer than a moment, and is as good as before', async () => {
  using centrifugo = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Promise<Response>(() => {}) })
  const error = spyOn(console, 'error').mockImplementation(() => {})
  const gate = createGate(readSettings({ ...env, GATE_CENTRIFUGO_URL: centrifugo.url.href }))
  const startedAt = performance.now()
  const answer = await gate.answer(
    new Request('http://gate/v1/token', {
      method: 'POST',
      headers: { authorization: 'Bearer one' },
      body: JSON.stringify({ user: '1', circles: ['user/1'], seconds: 60, readMs: 5 }),
    }),
  )
  expect(performance.now() - startedAt).toBeLessThan(300)
  expect(await answer.json()).toEqual({ token: expect.any(String) })
  error.mockRestore()
})

test('a move that was not carried out whole ends in a disconnection', async () => {
  const commands: Record<string, object>[] = []
  using centrifugo = Bun.serve({
    port: 0,
    async fetch(request) {
      const { commands: asked } = await request.json()
      commands.push(...asked)
      return Response.json({
        replies: asked.map((command: object) => ('subscribe' in command ? { error: { code: 102, message: '' } } : {})),
      })
    },
  })
  const error = spyOn(console, 'error').mockImplementation(() => {})
  const gate = createGate(readSettings({ ...env, GATE_CENTRIFUGO_URL: centrifugo.url.href }))
  const answer = await gate.answer(
    new Request('http://gate/v1/move', {
      method: 'POST',
      headers: { authorization: 'Bearer one' },
      body: JSON.stringify({ user: '1', join: ['group/a'], leave: ['group/b'] }),
    }),
  )
  error.mockRestore()
  expect(answer.status).toBe(200)
  /* The word first: whoever joins by the former pass after it sees that it is there, whoever has joined before is moved. The new before the old,
     and at the end back with a new pass. The questions between them are for the open queries of the circle. */
  const done = commands
    .flatMap((command) => Object.keys(command))
    .filter((name) => !['info', 'channels'].includes(name))
  expect(done).toEqual(['broadcast', 'subscribe', 'unsubscribe', 'broadcast', 'disconnect'])
})

test('a disconnection whose word for the tabs that are away was not kept is none: the portal says it again', async () => {
  using centrifugo = Bun.serve({
    port: 0,
    async fetch(request) {
      const { commands } = await request.json()
      return Response.json({
        replies: commands.map((command: object) => ('broadcast' in command ? { error: { code: 100 } } : {})),
      })
    },
  })
  const error = spyOn(console, 'error').mockImplementation(() => {})
  const gate = createGate(readSettings({ ...env, GATE_CENTRIFUGO_URL: centrifugo.url.href }))
  const answer = await gate.answer(
    new Request('http://gate/v1/disconnect', {
      method: 'POST',
      headers: { authorization: 'Bearer one' },
      body: JSON.stringify({ user: '1' }),
    }),
  )
  error.mockRestore()
  expect(answer.status).toBe(503)
})

describe('whoever has a record open', () => {
  /* The transactions are not data of anybody. */
  const mark = { t: 'claims', d: { at: '7:100' } }
  /** A Centrifugo whose list of channels is what the test says, and what was sent to it. */
  function start(channels: () => Promise<Record<string, number>> | Record<string, number> | undefined, nodes = 1) {
    const sent: string[][] = []
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const { commands } = (await request.json()) as { commands: Record<string, { channels: string[] }>[] }
        const replies = await Promise.all(
          commands.map(async (command) => {
            if (command.info) return { info: { nodes: Array.from({ length: nodes }, () => ({})) } }
            if (command.channels) {
              const found = await channels()
              if (!found) return { error: { code: 100, message: 'internal server error' } }
              const counts = Object.entries(found).map(([name, count]) => [name, { num_clients: count }])
              return { channels: { channels: Object.fromEntries(counts) } }
            }
            sent.push(command.broadcast!.channels)
            return {
              broadcast: { responses: command.broadcast!.channels.map(() => ({ result: { offset: 1, epoch: 'e' } })) },
            }
          }),
        )
        return Response.json({ replies })
      },
    })
    const gate = createGate(readSettings({ ...env, GATE_CENTRIFUGO_URL: server.url.href, GATE_CENTRIFUGO_NODES: '2' }))
    const publish = async (...messages: object[]) => {
      const answer = await gate.answer(
        new Request('http://gate/v1/publish', {
          method: 'POST',
          headers: { authorization: 'Bearer one' },
          body: JSON.stringify({ messages }),
        }),
      )
      return { status: answer.status, body: await answer.json() }
    }
    return { publish, sent, [Symbol.dispose]: () => void server.stop(true) }
  }

  test('hears of a bulk: of this portal and this kind; when nobody has one open nothing is sent, and it is no loss', async () => {
    const open = { 'item:my-app.claims/7': 2, 'item:my-app.claims2/8': 1, 'item:other.claims/9': 1, 'user:my-app.1': 1 }
    using stand = start(() => open, 2)
    const { body } = await stand.publish(
      { to: ['item/claims/*', 'group/a'], frame: mark },
      { to: ['item/notes/*'], frame: mark },
      { to: ['group/b'], frame: mark },
    )
    expect(stand.sent).toEqual([['group:my-app.a', 'item:my-app.claims/7'], ['group:my-app.b']])
    expect(body.published).toEqual([
      { offset: 1, epoch: 'e' },
      { offset: 0, epoch: '' },
      { offset: 1, epoch: 'e' },
    ])
  })

  test('is counted after the change is known: a count asked before it may lack who has come between', async () => {
    const asked = Promise.withResolvers<void>()
    let isFirst = true
    const first = Promise.withResolvers<Record<string, number>>()
    using stand = start(() => {
      if (!isFirst) return { 'item:my-app.claims/7': 1 }
      isFirst = false
      asked.resolve()
      return first.promise
    }, 2)
    const before = stand.publish({ to: ['group/a'], frame: mark })
    await asked.promise
    const bulk = stand.publish({ to: ['item/claims/*'], frame: mark })
    await Bun.sleep(30)
    first.resolve({})
    await Promise.all([before, bulk])
    expect(stand.sent).toContainEqual(['item:my-app.claims/7'])
  })

  test.each<[what: string, channels: () => Record<string, number> | undefined, nodes: number]>([
    ['the count fails', () => undefined, 2],
    ['a node is silent', () => ({ 'item:my-app.claims/7': 1 }), 1],
    [
      'more of them than a call may carry',
      () => Object.fromEntries(Array.from({ length: 1001 }, (_, id) => [`item:my-app.claims/${String(id)}`, 1])),
      2,
    ],
  ])('everybody instead of silence: %s', async (_what, channels, nodes) => {
    using stand = start(channels, nodes)
    expect((await stand.publish({ to: ['item/claims/*', 'group/a'], frame: mark })).status).toBe(200)
    expect(stand.sent).toEqual([['all:my-app']])
  })
})

test('the gate is built into one file where nothing is installed, and starts from it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-'))
  try {
    await cp(join(import.meta.dir, '../../src'), join(dir, 'src'), { recursive: true })
    const build = Bun.spawnSync(['bun', 'build', 'src/realtime/gate/main.ts', '--target=bun', '--outfile=gate.js'], {
      cwd: dir,
    })
    expect(build.stderr.toString()).toBe('')
    expect(build.exitCode).toBe(0)
    await rm(join(dir, 'src'), { recursive: true })
    const gate = Bun.spawn([process.execPath, 'gate.js'], { cwd: dir, env: { ...env, PORT: '0' }, stdout: 'pipe' })
    const { value } = await gate.stdout.getReader().read()
    gate.kill('SIGKILL')
    expect(new TextDecoder().decode(value)).toMatch(/порт \d+, порталы: my-app, other/u)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
