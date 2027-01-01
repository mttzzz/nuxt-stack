import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Server } from 'bun'
import type { Centrifuge } from 'centrifuge'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import { isOverdue } from '../../src/realtime/client/life.ts'
import { CENTRIFUGO_CONFIG, type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import type { Circle, GateCalls } from '../../src/realtime/protocol.ts'
import { ask, closeTabs, KEYS, openTab, REDIS, until } from './gate-helpers.ts'

/* `docs/realtime-bare.md` taken at its word: its `curl` lines, its PHP class and its client are run as they stand, against the real
   gate and two real nodes of Centrifugo. */

setDefaultTimeout(60_000)

const REPO = join(import.meta.dir, '../..')
const PAGE = await Bun.file(join(REPO, 'docs/realtime-bare.md')).text()
const blocks = (lang: string): string[] =>
  Array.from(
    PAGE.matchAll(new RegExp(`^\`\`\`${lang}\n(?<code>.*?)^\`\`\`$`, 'gmsu')),
    ({ groups }) => groups!['code']!,
  )

/* As the manifest of an extension fixes its id. */
const extensionKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'der' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).publicKey
const EXTENSION = new Bun.CryptoHasher('sha256')
  .update(extensionKey)
  .digest('hex')
  .slice(0, 32)
  .replaceAll(/./gu, (digit) => String.fromCodePoint(97 + Number.parseInt(digit, 16)))

let kit: RealtimeKit
let dir: string
let server: Server<undefined>
let browser: Browser

/* What the backend of the caller knows: the circles of a person, who has signed out; and what was asked of it. */
const circles = new Map<string, Circle[]>()
const signedOut = new Set<string>()
const passes = new Map<string, number>()
const reads = new Map<string, number>()
const heardByExtension: string[] = []
const circlesOf = (user: string): Circle[] => circles.get(user) ?? ['all', `user/${user}`]
const count = (of: Map<string, number>, user: string): number => of.get(user) ?? 0

/** The files of the page, each as its own name says; the host of the message service is the kit. */
async function writeExamples(host: string): Promise<void> {
  await Promise.all(
    blocks('ts').map((code) => {
      const name = /^\/\/ (?<name>\S+\.ts)\n/u.exec(code)?.groups!['name']
      if (name === undefined) throw new Error(`an example without the name of its file:\n${code}`)
      return Bun.write(join(dir, name), code.replaceAll('https://live.example.com', host))
    }),
  )
  const [php] = blocks('php')
  await Bun.write(join(dir, 'LiveGate.php'), php!)
}

async function build(entry: string, options: Partial<Bun.BuildConfig> = {}): Promise<Bun.BuildOutput> {
  const built = await Bun.build({ entrypoints: [join(dir, entry)], target: 'browser', minify: true, ...options })
  if (!built.success) throw new AggregateError(built.logs, `${entry} does not build`)
  return built
}

/* What a page of the test adds around the examples: `?user=` is who is signed in, `&live` takes `live.ts` without the lock. */
const HARNESS = `
const query = new URLSearchParams(location.search)
const user = query.get('user')!
const heard: object[] = []
const own = {
  heard,
  async pass() {
    const answer = await fetch('/pass?user=' + user)
    return answer.status === 401 ? undefined : (await answer.json()).token
  },
  async read() {
    await fetch('/read?user=' + user)
  },
  show: (frame: { t: string; d?: unknown }, circle: string) => heard.push({ t: frame.t, d: frame.d, circle }),
  join: async (_channel: string, _token: string) => {},
}
Object.assign(window, own)
// Which example runs is chosen by the address, and the one not chosen must not run.
if (query.has('live')) {
  const { connectLive } = await import('./live.ts')
  await own.read()
  const { client } = connectLive({ host: 'HOST', pass: own.pass, read: own.read, message: own.show })
  Object.assign(window, {
    state: () => client.state,
    async join(channel: string, token: string) {
      const record = client.newSubscription(channel, { token })
      record.on('publication', ({ data }) => own.show(data, 'record'))
      record.subscribe()
      await record.ready()
    },
  })
} else await import('./widget.ts')
`

const EXTENSION_GLOBALS = `
Object.assign(globalThis, {
  pass: async () => (await (await fetch('BACKEND/pass?user=extension')).json()).token,
  read: async () => {
    await fetch('BACKEND/read?user=extension')
  },
  show: (frame: { t: string }) => void fetch('BACKEND/heard', { method: 'POST', body: frame.t }),
})
`

async function answer(request: Request): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url)
  const user = searchParams.get('user') ?? ''
  if (pathname === '/') {
    return new Response('<!doctype html><script type="module" src="/app/harness.js"></script>', {
      headers: { 'content-type': 'text/html' },
    })
  }
  if (pathname.startsWith('/app/')) return new Response(Bun.file(join(dir, pathname)))
  if (pathname === '/heard') heardByExtension.push(await request.text())
  if (pathname === '/read') reads.set(user, count(reads, user) + 1)
  if (pathname === '/pass') {
    if (signedOut.has(user)) return new Response(null, { status: 401 })
    passes.set(user, count(passes, user) + 1)
    const { body } = await ask(kit, 'token', { user, circles: circlesOf(user), seconds: 600 })
    return Response.json({ token: body.token })
  }
  return new Response('ok')
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-bare-'))
  await mkdir(join(dir, 'node_modules/@mttzzz'), { recursive: true })
  await symlink(REPO, join(dir, 'node_modules/@mttzzz/nuxt-stack'))
  await Promise.all(
    ['centrifuge', 'typescript'].map((name) =>
      symlink(join(REPO, 'node_modules', name), join(dir, 'node_modules', name)),
    ),
  )
  kit = await startRealtime({
    portals: KEYS,
    redis: REDIS,
    origins: ['https://*.example.com', 'http://*.shop.localhost:*', `chrome-extension://${EXTENSION}`],
  })
  await writeExamples(kit.url)
  await Bun.write(join(dir, 'harness.ts'), HARNESS.replace('HOST', kit.url))
  await build('harness.ts', { outdir: join(dir, 'app'), splitting: true })
  server = Bun.serve({ port: 0, fetch: answer })
  browser = await chromium.launch()
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.stop(true)
  await kit?.stop()
  await rm(dir, { recursive: true, force: true })
})

const present = async (user: string): Promise<boolean> => (await ask(kit, 'present', { user })).body.isPresent
const listeners = async (user: string): Promise<number> =>
  (await ask(kit, 'listeners', { circles: [`user/${user}`] })).body.counts[0]!
const tell = (to: Circle, t: string, d?: unknown) => ask(kit, 'publish', { messages: [{ to: [to], frame: { t, d } }] })

/* Every call the gate has, so that a new one gets its example. */
const CALLS: Record<keyof GateCalls, true> = {
  publish: true,
  token: true,
  itemToken: true,
  listeners: true,
  positions: true,
  present: true,
  disconnect: true,
  move: true,
  stats: true,
}

/** A value with `…` stands for any text that holds what is before it. */
function matching(value: unknown): unknown {
  if (typeof value === 'string') return value.endsWith('…') ? expect.stringContaining(value.slice(0, -1)) : value
  if (Array.isArray(value)) return value.map(matching)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, own]) => [name, matching(own)]))
}

test('every `curl` of the page gets the answer written under it, and every call of the gate has one', async () => {
  const examples: { command: string; status: number; body: unknown }[] = []
  for (const block of blocks('sh')) {
    let command = ''
    for (const line of block.split('\n')) {
      const written = /^# → (?<status>\d{3}) (?<body>.+)$/u.exec(line)?.groups
      if (!written) command += `${line}\n`
      else {
        examples.push({ command, status: Number(written['status']), body: JSON.parse(written['body']!) })
        command = ''
      }
    }
    expect(command.trim()).toBe('')
  }
  const called = examples.map(({ command }) => /\$GATE\/v1\/(?<call>\w+)/u.exec(command)!.groups!['call']!)
  expect([...new Set(called)].filter((call) => call !== 'nothing').toSorted()).toEqual(Object.keys(CALLS).toSorted())

  for (const { command, status, body } of examples) {
    const child = Bun.spawn(['bash', '-c', command.replace(/^curl /mu, "curl -sS -w '\\n%{http_code}' ")], {
      env: { ...process.env, GATE: kit.gate, KEY: KEYS['my-app'] },
      stdout: 'pipe',
    })
    const [said, code] = (await Bun.readableStreamToText(child.stdout)).split('\n')
    expect({ command, status: Number(code), body: JSON.parse(said!) }).toEqual({
      command,
      status,
      body: matching(body),
    })
  }
})

test('a server in TypeScript gets a pass, nothing from a gate that is down, and is told of a defect of its own', async () => {
  const { passFor } = (await import(join(dir, 'pass.ts'))) as { passFor: (user: string) => Promise<string | undefined> }
  const { REALTIME_GATE_URL, REALTIME_GATE_KEY } = process.env
  try {
    delete process.env['REALTIME_GATE_URL']
    expect(await passFor('17')).toBeUndefined()
    Object.assign(process.env, { REALTIME_GATE_URL: kit.gate, REALTIME_GATE_KEY: KEYS['my-app'] })
    expect(await passFor('17')).toStartWith('eyJ')
    await expect(passFor('a b')).rejects.toThrow('a defect of the call: 422')
    process.env['REALTIME_GATE_URL'] = 'http://127.0.0.1:1'
    expect(await passFor('17')).toBeUndefined()
  } finally {
    for (const [name, value] of Object.entries({ REALTIME_GATE_URL, REALTIME_GATE_KEY })) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

const PHP = `<?php
declare(strict_types=1);
require __DIR__ . '/LiveGate.php';
[, $gate, $key, $loud] = $argv;
$live = new LiveGate($gate, $key);
$user = LiveGate::name('anna@example.com');
$live->publish(["user/$user"], 'orders', ['ids' => ['42']], 'order-42');
$live->publish(["user/$user"], 'orders', ['ids' => ['42']], 'order-42');
$out = ['user' => $user, 'present' => $live->present($user), 'positions' => $live->positions(["user/$user"])];
$out['token'] = $live->token($user, ['all', "user/$user"]);
$live->move($user, ['group/php']);
usleep(300_000);
$live->publish(['group/php'], 'joined');
$live->disconnect($user);
try {
    $live->token('a b', []);
} catch (LiveRefused) {
    $out['isRefused'] = true;
}
try {
    (new LiveGate($gate, 'not-a-key'))->disconnect($user);
} catch (LiveLost) {
    $out['isLost'] = true;
}
$out['unknown'] = (new LiveGate('http://127.0.0.1:1', $key))->present($user);
// Another key tells 1,000 circles at a time until it has used up its share.
$circles = array_map(static fn (int $at): string => "group/$at", range(1, 1000));
try {
    for ($at = 0; $at < 20; $at++) {
        (new LiveGate($gate, $loud))->publish($circles, 'loud');
    }
} catch (LiveLost $full) {
    $out['retryAfter'] = $full->retryAfter;
}
echo json_encode($out);
`

const php = process.env['PHP'] ?? Bun.which('php')

test.skipIf(!php)('the PHP class of the page: publishes once by a key, gives a pass, moves, disconnects', async () => {
  const tab = await openTab(kit, { user: 'anna~40example.com', circles: ['all', 'user/anna~40example.com'] })
  try {
    /* A count of connections is up to a second old, and `present` reads it. */
    await until(() => present('anna~40example.com'), 'вкладка посчитана')
    await Bun.write(join(dir, 'run.php'), PHP)
    const child = Bun.spawn([php!, join(dir, 'run.php'), kit.gate, KEYS['my-app'], KEYS.other], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, errors, code] = await Promise.all([
      Bun.readableStreamToText(child.stdout),
      Bun.readableStreamToText(child.stderr),
      child.exited,
    ])
    expect({ code, errors }).toEqual({ code: 0, errors: '' })
    expect(JSON.parse(out)).toEqual({
      user: 'anna~40example.com',
      present: true,
      positions: { 'user/anna~40example.com': { offset: 1, epoch: expect.any(String) } },
      token: expect.stringMatching(/^eyJ/u),
      isRefused: true,
      isLost: true,
      unknown: null,
      retryAfter: 1,
    })
    await until(() => tab.breaks.includes(3014), 'отключён с кодом 3014')
    expect(tab.heard.map(({ frame }) => frame.t).filter((t) => !t.startsWith('@'))).toEqual(['orders', 'joined'])
  } finally {
    closeTabs()
  }
})

interface Heard {
  t: string
  d?: unknown
  circle: string
}
const heard = (page: Page): Promise<Heard[]> => page.evaluate('window.heard')
const topics = async (page: Page): Promise<string[]> => (await heard(page)).map(({ t }) => t)

describe('a page of another origin', () => {
  const contexts: BrowserContext[] = []
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()))
  })

  const context = async (): Promise<BrowserContext> => {
    const own = await browser.newContext()
    contexts.push(own)
    return own
  }
  const address = (user: string, query = '', host = 'www.shop.localhost'): string =>
    `http://${host}:${String(server.port)}/?user=${user}${query}`

  /** `live.ts` alone on a page, joined and read. */
  async function open(user: string, own?: BrowserContext): Promise<Page> {
    const page = await (own ?? (await context())).newPage()
    await page.goto(address(user, '&live'))
    await until(async () => (await present(user)) && count(reads, user) === 2, `вкладка ${user}`)
    return page
  }

  test.each<[name: string, user: string, blocked: string[]]>([
    ['websocket', 'socket', []],
    ['http_stream', 'stream', ['websocket']],
  ])('%s: hears its circles and an open record', async (transport, user, blocked) => {
    const own = await context()
    if (blocked.includes('websocket')) await own.addInitScript('window.WebSocket = undefined')
    const asked: string[] = []
    own.on('request', (request) => asked.push(new URL(request.url()).pathname))
    own.on('page', (page) => page.on('websocket', (socket) => asked.push(new URL(socket.url()).pathname)))
    const page = await open(user, own)
    await tell(`user/${user}`, 'orders', { ids: ['1'] })
    const { body } = await ask(kit, 'itemToken', { user, circle: 'item/orders/7', seconds: 60 })
    await page.evaluate(`window.join(${JSON.stringify(body.channel)}, ${JSON.stringify(body.token)})`)
    await tell('item/orders/7', 'progress')
    await until(async () => (await heard(page)).length === 2, 'оба сообщения')
    expect(await heard(page)).toEqual([
      { t: 'orders', d: { ids: ['1'] }, circle: `user/${user}` },
      { t: 'progress', circle: 'record' },
    ])
    expect(asked).toContain(`/connection/${transport}`)
  })

  test('an origin that no pattern takes is not let in', async () => {
    const page = await (await context()).newPage()
    await page.goto(address('stranger', '&live', 'www.other.localhost'))
    await until(
      () => kit.nodes.some((node) => node.output().includes('request Origin is not authorized')),
      'отказ в логе Centrifugo',
    )
    expect(await present('stranger')).toBe(false)
  })

  test('`move` brings a new pass, `@resync` a read, once in 30 s', async () => {
    circles.set('mover', ['all', 'user/mover', 'group/a'])
    const own = await context()
    await own.clock.install()
    const page = await open('mover', own)
    circles.set('mover', ['all', 'user/mover', 'group/b'])
    await ask(kit, 'move', { user: 'mover', join: ['group/b'], leave: ['group/a'] })
    await until(
      async () => count(passes, 'mover') === 2 && (await page.evaluate('window.state()')) === 'connected',
      'соединение с новым пропуском',
      10_000,
      async () => ({
        passes: count(passes, 'mover'),
        reads: count(reads, 'mover'),
        state: await page.evaluate('window.state()'),
      }),
    )
    await until(() => count(reads, 'mover') > 2, 'чтение после смены кругов')
    await tell('group/a', 'left')
    await tell('group/b', 'joined')
    await until(async () => (await topics(page)).includes('joined'), 'сообщение нового круга')
    expect(await topics(page)).toEqual(['joined'])

    const before = count(reads, 'mover')
    /* A circle keeps its order: what is told after `@resync` is on the screen when the tab has taken it too. */
    const resync = async (marker: string): Promise<void> => {
      await tell('group/b', '@resync')
      await tell('group/b', marker)
      await until(async () => (await topics(page)).includes(marker), marker)
      await page.clock.fastForward('00:06')
    }
    await resync('one')
    await until(() => count(reads, 'mover') === before + 1, 'чтение после @resync')
    await resync('two')
    /* Real time for a read that must not come: the page's clock is past its time already. */
    await Bun.sleep(300)
    expect(count(reads, 'mover')).toBe(before + 1)
    await page.clock.fastForward('00:30')
    await until(() => count(reads, 'mover') === before + 2, 'отложенное чтение')
    expect(await topics(page)).toEqual(['joined', 'one', 'two'])
  })

  test('`@pass` and `disconnect`: a new pass and a read; with nobody signed in any more it stays closed', async () => {
    const page = await open('ended')
    /* The gate says it before it closes a connection, and the tab may leave before the close arrives: it reads on this word. */
    await tell('user/ended', '@pass')
    await until(
      async () => count(reads, 'ended') === 3 && (await page.evaluate('window.state()')) === 'connected',
      'чтение после @pass',
    )
    expect(count(passes, 'ended')).toBe(2)

    await ask(kit, 'disconnect', { user: 'ended' })
    await until(() => count(passes, 'ended') === 3 && count(reads, 'ended') > 3, 'новый пропуск и чтение')

    signedOut.add('ended')
    await ask(kit, 'disconnect', { user: 'ended' })
    await until(async () => !(await present('ended')), 'вкладка ушла')
    /* The longest first pause of a return is 1 s: nothing must come back after it. */
    await Bun.sleep(2_500)
    expect(await present('ended')).toBe(false)
  })

  test('closed for good, it comes back after some minutes', async () => {
    const own = await context()
    await own.clock.install()
    const page = await open('banned', own)
    const closed = await fetch(`${kit.api}/api/disconnect`, {
      method: 'POST',
      headers: { 'x-api-key': kit.apiKey },
      body: JSON.stringify({ user: 'my-app.banned', disconnect: { code: 3503, reason: 'for good' } }),
    })
    expect(closed.status).toBe(200)
    await until(async () => !(await present('banned')), 'вкладка закрыта')
    await page.clock.fastForward('04:00')
    /* A return, had there been one, takes a moment of real time. */
    await Bun.sleep(1_500)
    expect(await present('banned')).toBe(false)
    await page.clock.fastForward('07:00')
    await until(async () => count(passes, 'banned') === 2 && (await present('banned')), 'вкладка вернулась')

    /* 3502, «nothing said in time», is a page that was asleep: no minutes of waiting. */
    await fetch(`${kit.api}/api/disconnect`, {
      method: 'POST',
      headers: { 'x-api-key': kit.apiKey },
      body: JSON.stringify({ user: 'my-app.banned', disconnect: { code: 3502, reason: 'stale' } }),
    })
    await until(() => count(passes, 'banned') === 3, 'вкладка вернулась сразу')
  })

  test('one connection a browser, handed over by a hidden tab and by a closed one', async () => {
    const own = await context()
    await own.clock.install()
    const sockets = new Map<Page, number>()
    own.on('page', (page) =>
      page.on('websocket', (socket) => {
        sockets.set(page, (sockets.get(page) ?? 0) + 1)
        socket.on('close', () => sockets.set(page, sockets.get(page)! - 1))
      }),
    )
    const look = (page: Page, isHidden: boolean) =>
      page.evaluate(`Object.defineProperty(document, 'hidden', { value: ${String(isHidden)}, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'))`)

    const first = await own.newPage()
    await first.goto(address('tabs'))
    await until(() => present('tabs'), 'первая вкладка')
    const second = await own.newPage()
    await second.goto(address('tabs'))
    await until(() => count(passes, 'tabs') === 1 && count(reads, 'tabs') >= 3, 'вторая прочитала')

    await tell('user/tabs', 'one')
    await until(async () => (await topics(first)).includes('one') && (await topics(second)).includes('one'), 'обе')
    expect([sockets.get(first), sockets.get(second) ?? 0]).toEqual([1, 0])

    await look(first, true)
    await first.clock.fastForward('01:01')
    await until(() => sockets.get(first) === 0 && sockets.get(second) === 1, 'соединение у второй')
    await until(async () => (await listeners('tabs')) === 1, 'одно соединение')
    await look(first, false)
    await second.close()
    await until(() => sockets.get(first) === 1, 'соединение вернулось к первой')
    await until(async () => (await listeners('tabs')) === 1, 'одно соединение')
  })
})

describe('a program without an origin', () => {
  interface Live {
    client: Centrifuge
    close: () => void
  }
  const connect = async (user: string, positions?: object) => {
    /* The file is written from the page as the test runs. */
    const { connectLive } = await import(join(dir, 'live.ts'))
    const got = { heard: [] as Heard[], reads: 0 }
    const live: Live = connectLive({
      host: kit.url,
      positions,
      pass: async () => (await ask(kit, 'token', { user, circles: circlesOf(user), seconds: 600 })).body.token,
      read: () => {
        got.reads += 1
      },
      message: ({ t, d }: { t: string; d?: unknown }, circle: string) => got.heard.push({ t, d, circle }),
    })
    return { ...got, live, got }
  }

  test('reads nothing twice with positions, and once when something was published since them', async () => {
    circles.set('program', ['all', 'user/program', 'group/account.7'])
    const asked = circlesOf('program')
    const { positions } = (await ask(kit, 'positions', { circles: asked })).body
    const fresh = await connect('program', positions)
    await until(() => present('program'), 'программа соединилась')
    /* Real time for a read that must not come: it would be made in the task after `subscribed`. */
    await Bun.sleep(300)
    expect(fresh.got.reads).toBe(0)
    await tell('group/account.7', 'orders')
    await until(() => fresh.got.heard.length === 1, 'сообщение')
    expect(fresh.got.heard[0]).toEqual({ t: 'orders', d: undefined, circle: 'group/account.7' })
    fresh.live.close()

    const stale = await connect('program', positions)
    await until(() => stale.got.reads === 1, 'чтение')
    /* And no second one. */
    await Bun.sleep(300)
    expect(stale.got.reads).toBe(1)
    stale.live.close()
  })

  test('reads again when the history no longer holds what was said meanwhile, or a circle is not in the new pass', async () => {
    circles.set('away', ['all', 'user/away', 'group/long', 'group/given'])
    const away = await connect('away')
    await until(() => present('away'), 'программа соединилась')
    await until(() => away.got.reads === 1, 'первое чтение')

    away.live.client.disconnect()
    /* A circle keeps 100 messages. */
    for (const size of [100, 1]) {
      await ask(kit, 'publish', {
        messages: Array.from({ length: size }, () => ({ to: ['group/long'], frame: { t: 'orders' } })),
      })
    }
    away.live.client.connect()
    await until(() => away.got.reads === 2, 'чтение после потери')

    away.live.client.disconnect()
    circles.set('away', ['all', 'user/away', 'group/long'])
    away.live.client.setToken('')
    away.live.client.connect()
    await until(() => away.got.reads === 3, 'чтение после потери круга')
    away.live.close()
  })
})

test('origins are judged by patterns, a program sends none', async () => {
  /* The DOM's types know no headers here, Bun takes them. */
  const Socket = WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket
  const isLetIn = (origin?: string): Promise<boolean> => {
    const socket = new Socket(`${kit.url.replace('http', 'ws')}/connection/websocket`, {
      headers: origin === undefined ? {} : { origin },
    })
    const { promise, resolve } = Promise.withResolvers<boolean>()
    socket.addEventListener('open', () => {
      resolve(true)
      socket.close()
    })
    socket.addEventListener('error', () => resolve(false))
    return promise
  }
  const allowed = [
    undefined,
    'https://shop.example.com',
    'https://a.b.example.com',
    'HTTPS://Shop.Example.COM',
    `chrome-extension://${EXTENSION}`,
  ]
  const refused = [
    'https://example.com',
    'http://shop.example.com',
    'https://shop.example.com:8443',
    'https://evilexample.com',
    'https://shop.example.com.evil.test',
    'https://shop.example.org',
    `chrome-extension://${'a'.repeat(32)}`,
    'null',
  ]
  const judged = await Promise.all([...allowed, ...refused].map((origin) => isLetIn(origin)))
  expect(judged).toEqual([...allowed.map(() => true), ...refused.map(() => false)])
})

test('the worker of an extension connects and hears', async () => {
  const extension = join(dir, 'extension')
  const backend = `http://127.0.0.1:${String(server.port)}`
  await Bun.write(join(dir, 'globals.ts'), EXTENSION_GLOBALS.replaceAll('BACKEND', backend))
  await Bun.write(join(dir, 'background.ts'), `import './globals.ts'\nimport './worker.ts'\n`)
  await build('background.ts', { outdir: extension, naming: 'worker.js' })
  await Bun.write(
    join(extension, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'bare',
      version: '1',
      key: extensionKey.toString('base64'),
      minimum_chrome_version: '120',
      permissions: ['alarms'],
      host_permissions: ['http://127.0.0.1/*'],
      background: { service_worker: 'worker.js', type: 'module' },
    }),
  )
  /* No automation is attached: it would keep the worker alive by itself. */
  const chrome = Bun.spawn(
    [
      chromium.executablePath(),
      '--headless=new',
      '--no-sandbox',
      '--no-first-run',
      `--user-data-dir=${join(dir, 'profile')}`,
      `--load-extension=${extension}`,
      `--disable-extensions-except=${extension}`,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  )
  try {
    await until(() => present('extension'), 'расширение соединилось', 30_000)
    await tell('user/extension', 'call')
    await until(() => heardByExtension.includes('call'), 'расширение услышало')
  } finally {
    chrome.kill()
    await chrome.exited
  }
})

const SERVER = ['pass.ts']
const FILES = blocks('ts').map((code) => code.slice(3, code.indexOf('\n')))
test.each([
  /* Without the types of a server: a browser has no `process`. */
  ['browser', FILES.filter((name) => !SERVER.includes(name)), []],
  ['server', SERVER, ['bun']],
])('the examples for a %s type-check', async (_where, files, types) => {
  await Bun.write(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'bundler',
        lib: ['ESNext', 'DOM'],
        typeRoots: [join(REPO, 'node_modules/@types')],
        types,
        strict: true,
        noEmit: true,
        allowImportingTsExtensions: true,
      },
      files,
    }),
  )
  const child = Bun.spawn(['bun', 'check', '-p', 'tsconfig.json'], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  expect({ code, said: code === 0 ? '' : stdout + stderr }).toEqual({ code: 0, said: '' })
})

test('the client is as heavy as the page says', async () => {
  const [bundle] = (await build('live.ts')).outputs
  const gzip = Bun.gzipSync(new Uint8Array(await bundle!.arrayBuffer())).byteLength
  const stated = Number(/(?<kib>\d+) KB gzip/u.exec(PAGE)!.groups!['kib'])
  expect(Math.abs(gzip / 1000 - stated)).toBeLessThan(2)
})

/* A tab takes 20 s of silence for a dead connection, Chrome stops the worker of an extension after 30 s without an event, and a ping is
   what arrives on a quiet connection. */
test('the ping of the server keeps a tab and a worker awake', async () => {
  const { client } = await Bun.file(CENTRIFUGO_CONFIG).json()
  const ms = Number(/^(?<seconds>\d+)s$/u.exec(client.ping_interval)!.groups!['seconds']) * 1000
  expect(isOverdue(0, ms)).toBe(false)
  expect(ms).toBeLessThan(30_000)
})
