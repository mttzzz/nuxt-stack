import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { applied, type State, stateOf, textOf } from '../../src/realtime/difference.ts'
import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { nameOfPerson } from '../../src/realtime/person.ts'
import { covers } from '../../src/realtime/place.ts'
import {
  CHANNEL_HEADER,
  JOIN_HEADER,
  PUSH,
  type Push,
  REPORT_HEADER,
  REREAD_HEADER,
  type RealtimeItemPass,
  type RealtimePass,
} from '../../src/realtime/protocol.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { scrape } from './metrics-scrape.ts'
import { type Heard, openSocket } from './server-socket.ts'

/* Two pods of a consumer's production build with the package's sign-in on Postgres, the real gate and the real Centrifugo. */

setDefaultTimeout(60_000)

const KEY = 'a'.repeat(40)

let database: TestDatabase
let kit: RealtimeKit
let dir: string
let first: RunningServer
let second: RunningServer
const cleanups: (() => unknown)[] = []

const start = async (env: Record<string, string> = {}): Promise<RunningServer> => {
  const pod = await startServer(dir, {
    POSTGRES_URL: database.url,
    BETTER_AUTH_SECRET: 'fixture-secret-fixture-secret-fixture',
    BETTER_AUTH_URL: 'http://localhost',
    REALTIME_GATE_URL: kit.gate,
    REALTIME_GATE_KEY: KEY,
    ...env,
  })
  cleanups.push(() => pod.kill('SIGKILL'))
  return pod
}

beforeAll(async () => {
  database = await openTestDatabase(175)
  await database.client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists "user", "session", "account", "verification", "members";
    create table "user" (
      id text primary key, name text not null, email text not null unique, email_verified boolean not null, image text,
      created_at timestamptz(3) not null, updated_at timestamptz(3) not null, role text, banned boolean, ban_reason text,
      ban_expires timestamptz(3)
    );
    create table "session" (
      id text primary key, token text not null unique, user_id text not null, expires_at timestamptz(3) not null, ip_address text,
      user_agent text, impersonated_by text, created_at timestamptz(3) not null, updated_at timestamptz(3) not null
    );
    create table "account" (
      id text primary key, account_id text not null, provider_id text not null, user_id text not null, password text,
      access_token text, refresh_token text, id_token text, access_token_expires_at timestamptz(3),
      refresh_token_expires_at timestamptz(3), scope text, created_at timestamptz(3) not null, updated_at timestamptz(3) not null
    );
    create table "verification" (
      id text primary key, identifier text not null, value text not null, expires_at timestamptz(3) not null,
      created_at timestamptz(3) not null, updated_at timestamptz(3) not null
    );
    create table "members" (person text not null, team text not null);
  `)
  kit = await startRealtime({ portals: { 'my-app': KEY } })
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/server-app'),
    project: ['@types', 'better-auth', 'drizzle-orm', 'postgres', 'typescript', 'zod'],
  })
  const migration = Bun.spawn(['bun', 'migrate.ts'], { cwd: dir, env: { ...process.env, POSTGRES_URL: database.url } })
  expect(await migration.exited).toBe(0)
  await buildFixture(dir, {})
  ;[first, second] = await Promise.all([start(), start()])
  cleanups.length = 0
}, 600_000)

afterAll(async () => {
  for (const pod of [first, second]) pod?.kill('SIGKILL')
  await Promise.all([kit?.stop(), database?.client.end(), dir && removeFixture(dir)])
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** The browser's jar: an answer adds to it. */
function cookiesAfter({ headers }: Response, previous = ''): string {
  const jar = new Map(previous.split('; ').map((pair) => [pair.split('=')[0]!, pair]))
  for (const cookie of headers.getSetCookie()) {
    const [pair = ''] = cookie.split(';')
    jar.set(pair.split('=')[0]!, pair)
  }
  return [...jar.values()].filter(Boolean).join('; ')
}

const post = (pod: RunningServer, path: string, body: object, cookie = ''): Promise<Response> =>
  fetch(pod.origin + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost' },
    body: JSON.stringify(body),
  })

let people = 0
async function person(...teams: string[]) {
  people += 1
  const email = `user${String(people)}@example.com`
  const response = await post(first, '/api/auth/sign-up/email', { email, name: email, password: 'password-123' })
  expect(response.status).toBe(200)
  const { user } = (await response.json()) as { user: { id: string } }
  for (const team of teams) await database.client`insert into members (person, team) values (${user.id}, ${team})`
  return { id: user.id, email, cookie: cookiesAfter(response) }
}

const askPass = (pod: RunningServer, cookie: string): Promise<Response> =>
  fetch(`${pod.origin}/api/realtime/token`, { headers: { cookie } })

async function open(pod: RunningServer, cookie: string) {
  const response = await askPass(pod, cookie)
  expect(response.status).toBe(200)
  const pass: RealtimePass = await response.json()
  const socket = await openSocket(kit.url, pass.token)
  cleanups.push(() => socket.close())
  return { ...socket, pass }
}

const tell = async (pod: RunningServer, ...args: unknown[]): Promise<number> => {
  const response = await post(pod, '/api/tell', { args })
  expect(response.status).toBe(200)
  return ((await response.json()) as { ms: number }).ms
}

/** Without the changed rows of the people themselves. */
const told = ({ heard }: { heard: readonly Heard[] }): Heard[] =>
  heard.filter(({ frame }) => frame.t !== 'members' && frame.t !== 'user')

test('the types of a project: what may be told and to whom', async () => {
  const check = Bun.spawn(['bun', 'check', '-p', '.nuxt/tsconfig.server.json'], {
    cwd: dir,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const output = `${await new Response(check.stdout).text()}${await new Response(check.stderr).text()}`
  expect([await check.exited, output]).toEqual([0, expect.any(String)])
})

test('what one pod tells reaches the tab whose pass another one gave, in its circles only', async () => {
  const [anna, boris] = await Promise.all([person('north'), person('south')])
  const [hers, his] = await Promise.all([open(second, anna.cookie), open(first, boris.cookie)])
  const [row] = await database.client`select id from session where user_id = ${anna.id}`
  expect(hers.circles).toEqual(['all', 'group/north', `session/${String(row!.id)}`, `user/${anna.id}`])
  expect(hers.pass.seconds).toBeWithin(540, 601)

  /* To a list: a tab that is in two of its circles hears it twice and knows it by `i`. */
  await tell(first, ['group/north', `user/${anna.id}`], 'shifts', { group: 'north', days: ['2030-01-02'] })
  await tell(second, 'all', 'settings')
  await tell(first, `user/${boris.id}`, 'notice', { id: '1', unread: 1 }, { key: 'once' })
  await tell(second, `user/${boris.id}`, 'notice', { id: '1', unread: 1 }, { key: 'once' })
  await tell(first, 'all', 'settings', { last: true })
  await Promise.all([hers, his].map(({ heard }) => until('the last', async () => heard.find(({ frame }) => frame.d))))
  await until('the end', async () => (told(his).length >= 3 ? true : undefined))

  expect(
    told(hers)
      .map(({ circle, frame }) => `${circle} ${frame.t}`)
      .toSorted(),
  ).toEqual(['all settings', 'all settings', 'group/north shifts', `user/${anna.id} shifts`])
  const [one, two] = hers.heard.filter(({ frame }) => frame.t === 'shifts')
  expect(one!.frame.i).toBeString()
  expect(two!.frame.i).toBe(one!.frame.i)
  expect(told(his).map(({ circle, frame }) => `${circle} ${frame.t}`)).toEqual([
    'all settings',
    `user/${boris.id} notice`,
    'all settings',
  ])
})

test('the gate is down for a while: the writes go on, and whoever was told of something then reads again', async () => {
  const [anna, boris] = await Promise.all([person('north'), person('south')])
  const [hers, his] = await Promise.all([open(first, anna.cookie), open(first, boris.cookie)])

  await kit.gateProcess.kill()
  const waits = [
    await tell(first, 'group/north', 'shifts', { group: 'north', days: [] }),
    await tell(second, `user/${anna.id}`, 'notice', { id: '1', unread: 1 }),
    await tell(second, 'all', 'settings'),
  ]
  expect(Math.max(...waits)).toBeLessThan(200)
  expect((await askPass(first, anna.cookie)).status).toBe(503)
  const page = await fetch(`${first.origin}/api/bootstrap`, { headers: { cookie: anna.cookie } })
  expect(await page.json()).toEqual({ user: anna.id, positions: {} })
  await Bun.sleep(1_500)
  await kit.gateProcess.start()

  await Promise.all([
    hers.hears('@resync', 'group/north'),
    hers.hears('@resync', `user/${anna.id}`),
    hers.hears('settings', 'all'),
    his.hears('settings', 'all'),
  ])
  /* What does not concern him has not made him read everything. */
  expect(told(his).map(({ frame }) => frame.t)).toEqual(['settings'])
})

test('a row changed by hand tells of itself, and one changed while the gate was down does when it is back', async () => {
  const anna = await person('north')
  const hers = await open(first, anna.cookie)
  const { client } = database
  const mark = (name: string) =>
    until(name, async () => hers.heard.find(({ frame }) => frame.t === name && JSON.stringify(frame).includes(anna.id)))
  await client`update "user" set name = 'Anna' where id = ${anna.id}`
  expect(await mark('user')).toMatchObject({ circle: `user/${anna.id}`, frame: { d: { ids: [anna.id] } } })

  hers.heard.length = 0
  await kit.gateProcess.kill()
  try {
    await client`update "user" set name = 'Anna K.' where id = ${anna.id}`
    await Bun.sleep(1_500)
  } finally {
    await kit.gateProcess.start()
  }
  await mark('user')
})

test('a circle that is none costs the person that circle and not the pass', async () => {
  const anna = await person('two words', 'north')
  const hers = await open(first, anna.cookie)
  expect(hers.circles).toContain('group/north')
  await open(first, anna.cookie)
  expect(first.output().match(/circles: такого круга нет/gu)).toHaveLength(1)
})

test('a session that has ended closes the socket and gets no pass, though the cookie of the cache still lets it in', async () => {
  const anna = await person()
  const hers = await open(first, anna.cookie)
  const read = () => fetch(`${second.origin}/api/bootstrap`, { headers: { cookie: anna.cookie } })
  expect((await read()).status).toBe(200)

  await post(second, '/api/end', { person: anna.id })

  /* The code after which the SDK comes back for a new pass. */
  expect(await hers.closed()).toBe(3014)
  expect((await read()).status).toBe(200)
  const refused = await Promise.all([first, second].map((pod) => askPass(pod, anna.cookie)))
  expect(refused.map(({ status }) => status)).toEqual([401, 401])
  expect((await askPass(first, '')).status).toBe(401)
})

test('a pass takes the renewed cookie of the session along and is kept nowhere', async () => {
  const { cookie } = await person()
  const response = await askPass(first, cookie)
  expect(response.headers.getSetCookie().map((line) => line.split('=')[0])).toContain('better-auth.session_token')
  expect(response.headers.get('cache-control')).toBe('no-store')
})

test('a pass names the person as the session of the tab does, and another one when his row has changed', async () => {
  const anna = await person()
  const whoOf = async () => ((await (await askPass(first, anna.cookie)).json()) as RealtimePass).who
  const inTab = async () => {
    const response = await fetch(`${first.origin}/api/auth/get-session?disableCookieCache=true`, {
      headers: { cookie: anna.cookie },
    })
    /* The client of Better Auth makes dates of the texts. */
    const { user } = JSON.parse(await response.text(), (key, value: unknown) =>
      key.endsWith('At') && typeof value === 'string' ? new Date(value) : value,
    ) as { user: object }
    return nameOfPerson(user)
  }
  const before = await whoOf()
  expect(before).toBe(await inTab())
  await database.client`update "user" set updated_at = now() where id = ${anna.id}`
  expect(await whoOf()).toBe(before)
  await database.client`update "user" set role = 'admin' where id = ${anna.id}`
  expect(await whoOf()).not.toBe(before)
  expect(await whoOf()).toBe(await inTab())
})

test('an «enter as» visit hears what the person hears, and does not count as the person', async () => {
  const [anna, boss] = await Promise.all([person('north'), person('board')])
  await database.client`update "user" set role = 'admin' where id = ${boss.id}`
  const entered = await post(first, '/api/auth/admin/impersonate-user', { userId: anna.id }, boss.cookie)
  expect(entered.status).toBe(200)
  const visit = await open(second, cookiesAfter(entered, boss.cookie))
  expect(visit.circles).toContain(`user/${anna.id}`)
  expect(visit.circles).toContain('group/north')
  expect(visit.circles).not.toContain('group/board')

  const isPresent = async (id: string) => (await (await post(first, '/api/present', { person: id })).json()).isPresent
  expect(await isPresent(anna.id)).toBe(false)
  await open(first, anna.cookie)
  /* The gate counts once a second. */
  await until('her tab', async () => ((await isPresent(anna.id)) ? true : undefined))
})

test('a record is joined by whom its rule lets in', async () => {
  const [anna, boris] = await Promise.all([person('claims-17'), person()])
  const ask = (cookie: string, body: object) => post(first, '/api/realtime/item', body, cookie)
  const statuses = await Promise.all([
    ask(boris.cookie, { item: 'claim/17' }),
    ask(anna.cookie, { item: 'claim/18' }),
    ask(anna.cookie, { item: 'order/17' }),
    ask(anna.cookie, { item: 'toString/17' }),
    ask(anna.cookie, { item: 'claim' }),
    ask(anna.cookie, {}),
    ask('', { item: 'claim/17' }),
  ])
  expect(statuses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 400, 400, 401])

  const { token, channel } = (await (await ask(anna.cookie, { item: 'claim/17' })).json()) as RealtimeItemPass
  const hers = await open(first, anna.cookie)
  await hers.join(channel, token)
  await tell(second, 'item/claim/17', 'settings')
  await hers.hears('settings', 'item/claim/17')
})

test('a person who has moved hears the new circle at once, and the tab is told to ask for a new pass', async () => {
  const anna = await person('north')
  const hers = await open(first, anna.cookie)
  await post(second, '/api/move', { person: anna.id, circles: { join: ['group/south'], leave: ['group/north'] } })
  await hers.hears('@pass')
  await tell(first, 'group/north', 'shifts', { group: 'north', days: [] })
  await tell(first, 'group/south', 'shifts', { group: 'south', days: [] })
  await hers.hears('shifts', 'group/south')
  expect(told(hers).map(({ circle }) => circle)).not.toContain('group/north')
})

test('the first read takes the positions of all the circles', async () => {
  const anna = await person('north')
  await tell(first, 'group/north', 'shifts', { group: 'north', days: [] })
  const response = await fetch(`${first.origin}/api/bootstrap`, { headers: { cookie: anna.cookie } })
  const { positions } = (await response.json()) as { positions: Record<string, { offset: number; epoch: string }> }
  expect(Object.keys(positions).map((circle) => circle.split('/')[0])).toEqual(['all', 'user', 'session', 'group'])
  expect(positions['group/north']!.offset).toBeGreaterThan(0)
})

test('a pod told to stop in the middle of a message hands it over, or says what it has lost', async () => {
  const anna = await person()
  const hers = await open(first, anna.cookie)
  const leaving = await start()
  process.kill(kit.gateProcess.pid, 'SIGSTOP')
  try {
    await post(leaving, '/api/tell', { args: [`user/${anna.id}`, 'notice', { id: '1', unread: 1 }], isLoose: true })
    leaving.kill('SIGTERM')
    await Bun.sleep(1_300)
  } finally {
    process.kill(kit.gateProcess.pid, 'SIGCONT')
  }
  expect(await leaving.exited).toBe(0)
  /* A second and a half is within the patience of a call: the message itself. */
  await hers.hears('notice')

  const lost = await start()
  await kit.gateProcess.kill()
  try {
    await post(lost, '/api/tell', { args: [`user/${anna.id}`, 'notice', { id: '2', unread: 2 }], isLoose: true })
    lost.kill('SIGTERM')
    expect(await lost.exited).toBe(0)
  } finally {
    await kit.gateProcess.start()
  }
  expect(lost.output()).toContain('живые сообщения не доставлены')
})

test('without an address everything is silent, an address without a key stops the start', async () => {
  const bare = await start({ REALTIME_GATE_URL: '' })
  expect(bare.output().match(/живых сообщений нет: не задан REALTIME_GATE_URL/gu)).toHaveLength(1)
  const anna = await person('claims-17')
  expect(await tell(bare, 'all', 'settings')).toBeLessThan(5)
  const answers = await Promise.all([
    askPass(bare, anna.cookie),
    post(bare, '/api/realtime/item', { item: 'claim/17' }, anna.cookie),
    post(bare, '/api/realtime/item', { item: 'claim/18' }, anna.cookie),
    askPass(bare, ''),
  ])
  expect(answers.map(({ status }) => status)).toEqual([204, 204, 403, 401])

  await expect(start({ REALTIME_GATE_KEY: '' })).rejects.toThrow('ключа портала REALTIME_GATE_KEY нет')
})

describe('a pod that keeps rows in its memory', () => {
  const teams = async (pod: RunningServer, id: string, headers: Record<string, string> = {}): Promise<string[]> =>
    (await (await fetch(`${pod.origin}/api/teams?person=${id}`, { headers })).json()).teams
  const caused = { [REREAD_HEADER]: '1' }

  test('a read that a mark has caused gets the row as it is, though the pod has not looked yet', async () => {
    const { id } = await person('start')
    let stale = 0
    for (let at = 0; at < 20; at += 1) {
      await teams(second, id)
      await database.client`update members set team = ${`t${at}`} where person = ${id}`
      if ((await teams(second, id))[0] !== `t${at}`) stale += 1
      expect(await teams(second, id, caused)).toEqual([`t${at}`])
    }
    /* Otherwise the memory is not there, and nothing has been proven. */
    expect(stale).toBeGreaterThan(5)
  })

  test('the database does not answer about the changes: the wait has an end, and what was kept is dropped', async () => {
    const { id } = await person('start')
    /* It has heard of the insert, so nothing but the end of the wait drops what it keeps. */
    await teams(second, id, caused)
    const isOver = Promise.withResolvers<void>()
    const isLocked = Promise.withResolvers<void>()
    const lock = database.client.begin(async (tx) => {
      await tx`lock table nuxt_stack_realtime.reader in access exclusive mode`
      isLocked.resolve()
      await isOver.promise
    })
    try {
      await isLocked.promise
      await database.client`update members set team = 'other' where person = ${id}`
      const startedAt = performance.now()
      expect(await teams(second, id, caused)).toEqual(['other'])
      expect(performance.now() - startedAt).toBeWithin(900, 1_500)
    } finally {
      isOver.resolve()
      await lock
    }
  })
})

const readLive = async (pod: RunningServer, cookie: string, query: string, isCaused = true) => {
  const response = await fetch(`${pod.origin}/api/live?${query}`, {
    headers: { cookie, ...(isCaused && { [REREAD_HEADER]: '1' }) },
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown>, response }
}

test('those who wait share a run with their own sessions, which it does not renew; the pass does', async () => {
  const all = await Promise.all([person('east'), person('east'), person('east')])
  const { client } = database
  const long = '5 days'
  await client`update session set expires_at = now() + ${long}::interval, updated_at = now() - interval '2 days'`
  const expiry = async () => {
    const [row] = await client<{ days: number }[]>`
      select (extract(epoch from expires_at - now()) / 86400)::float8 as days from session where user_id = ${all[0].id}`
    return Math.round(row!.days)
  }
  /* The first run is of whoever came first: the rest are together in the next one. */
  const early = readLive(first, all[0].cookie, 'team=east&slow=0.2')
  await Bun.sleep(100)
  const answers = await Promise.all(all.map(({ cookie }) => readLive(first, cookie, 'team=east&slow=0.2')))
  expect((await early).status).toBe(200)
  expect(answers.map(({ body }) => body)).toEqual(all.map(({ id }) => ({ people: 3, me: id, together: 3 })))
  expect(answers[0]!.response.headers.getSetCookie()).toEqual([])
  expect(await expiry()).toBe(5)

  const forged = all[0].cookie.replace(/(?<token>session_token=[^.;]+)\.[^;]+/u, '$<token>.bm90IHNpZ25lZA%3D%3D')
  const refused = await Promise.all([forged, ''].map((cookie) => readLive(first, cookie, 'team=east')))
  expect(refused.map(({ status }) => status)).toEqual([401, 401])
  await client`update session set expires_at = now() - interval '1 second' where user_id = ${all[1].id}`
  expect((await readLive(first, all[1].cookie, 'team=east')).status).toBe(401)

  /* A wall screen nobody touches: its tab asks for a pass every ten minutes. */
  expect((await askPass(first, all[0].cookie)).status).toBe(200)
  expect(await expiry()).toBe(7)
})

test('a page many look at: the pod sends the difference, and it says which transactions it has seen', async () => {
  const crew = await Promise.all(Array.from({ length: 10 }, () => person('crew')))
  const { client } = database
  const read = (pod: RunningServer, cookie: string, wanted = '', query = 'team=crew') =>
    fetch(`${pod.origin}/api/pushed?${query}`, {
      headers: { cookie, [REREAD_HEADER]: '1', ...(wanted && { [JOIN_HEADER]: wanted }) },
    })
  const few = await read(first, crew[0]!.cookie)
  expect(few.headers.get(CHANNEL_HEADER)).toBeNull()
  await Promise.all(crew.map(({ cookie }) => read(first, cookie)))

  const { cookie } = crew[0]!
  const [item, tables] = (await read(first, cookie)).headers.get(CHANNEL_HEADER)!.split(' ')
  expect(tables).toBe('members')
  /* For another query, and for one who is not signed in: no pass. Another pod gives one just as well. */
  expect((await read(first, cookie, item, 'team=other')).headers.get(JOIN_HEADER)).toBeNull()
  expect((await read(first, '', item)).headers.get(JOIN_HEADER)).toBeNull()
  const answer = await read(second, cookie)
  const pass = await read(second, cookie, item)
  /* Nothing is read for a pass. */
  expect([pass.status, pass.headers.get('server-timing')]).toEqual([204, null])
  let state: State = stateOf(await answer.json())!
  const tab = await open(first, cookie)
  await tab.join(`item:my-app.${item!}`, pass.headers.get(JOIN_HEADER)!)

  const pushes = () => tab.heard.filter(({ frame }) => frame.t === PUSH).map(({ frame }) => frame.d as Push)
  const marks = () =>
    tab.heard.filter(({ frame }) => frame.t === 'members').map(({ frame }) => (frame.d as { at: string }).at)
  let laid = 0
  /** All the pushes so far, one laid upon the other, give what the server answers. */
  const lay = async () => {
    for (const { difference } of pushes().splice(laid)) {
      laid += 1
      if (difference) state = applied(state, difference)!
    }
    expect(JSON.parse(textOf(state))).toEqual(await (await read(second, cookie)).json())
  }

  const early = await client.reserve()
  await early`begin`
  await early`insert into members values ('0-early', 'crew')`
  await client`insert into members values ('1-late', 'crew')`
  await until('the first push', async () => (pushes().length > 0 && marks().length > 0) || undefined)
  const [late] = marks()
  expect(covers(pushes().at(-1)!.at!, late!)).toBe(true)
  await lay()

  const seen = pushes().at(-1)!.at!
  await early`commit`
  early.release()
  await until('the second mark', async () => marks().length > 1 || undefined)
  expect(covers(seen, marks()[1]!)).toBe(false)
  await until('the second push', async () => covers(pushes().at(-1)!.at!, marks()[1]!) || undefined)
  await lay()
})

test('a pod told to stop answers those who wait for a run', async () => {
  const [anna, boris] = await Promise.all([person('west'), person('west')])
  const leaving = await start()
  const one = readLive(leaving, anna.cookie, 'team=west&slow=0.4')
  await Bun.sleep(200)
  const waiting = [anna, boris].map(({ cookie }) => readLive(leaving, cookie, 'team=west&slow=0.4'))
  await Bun.sleep(50)
  const at = performance.now()
  leaving.kill('SIGTERM')
  expect((await Promise.all([one, ...waiting])).map(({ status }) => status)).toEqual([200, 200, 200])
  expect(await leaving.exited).toBe(0)
  /* Without the pause of four prices between two runs. */
  expect(performance.now() - at).toBeLessThan(1_300)
})

test('reads caused by marks go three at a time, a click passes them, and who has gone leaves the line', async () => {
  const { cookie } = await person('north')
  const read = (signal?: AbortSignal) =>
    fetch(`${first.origin}/api/slow`, { headers: { [REREAD_HEADER]: '1', cookie }, signal })
  const look = async () =>
    (await (await fetch(`${first.origin}/api/slow?look`)).json()) as { peak: number; asked: number }
  await look()

  const gone = new AbortController()
  const reads = Array.from({ length: 9 }, () => read())
  const left = Array.from({ length: 50 }, () => read(gone.signal).catch(() => undefined))
  await Bun.sleep(50)
  gone.abort()
  const started = performance.now()
  await fetch(`${first.origin}/api/slow`)
  const click = performance.now() - started
  expect((await Promise.all(reads)).map(({ status }) => status)).toEqual(reads.map(() => 200))
  await Promise.all(left)

  expect(click).toBeLessThan(180)
  /* The click is the fourth. */
  expect(await look()).toEqual({ peak: 4, asked: 10 })
})

test('what a pod has done is at the gate when it leaves: reads, their price, the line, passes, reports of tabs, the log', async () => {
  const anna = await person('north')
  /* Told after the first look at the metrics, her own row would be one change more. */
  await until('the log is told', async () => {
    const [untold] = await database.client`
      select from nuxt_stack_realtime.log, nuxt_stack_realtime.reader where not pg_visible_in_snapshot(tx, cursor) limit 1`
    return untold === undefined ? true : undefined
  })
  /* They hand over what the tests above have done, and leave the log to this one. */
  for (const other of [first, second]) other.kill('SIGTERM')
  await Promise.all([first.exited, second.exited])
  const pod = await start()
  const before = await scrape(kit.gate)
  const grown = async (name: string, labels: Record<string, string> = {}): Promise<number> => {
    const after = await scrape(kit.gate)
    return after(name, labels) - before(name, labels)
  }

  /* Nine at once, three places, 100 ms each: the second three wait 100 ms, the third 200. */
  const read = (path: string) => fetch(pod.origin + path, { headers: { [REREAD_HEADER]: '1', cookie: anna.cookie } })
  await Promise.all(Array.from({ length: 9 }, () => read('/api/slow?of=page')))
  /* The readings of their sessions wait in the same line, a few for all. */
  await read('/api/statement?ms=200')
  await fetch(`${pod.origin}/api/statement?ms=1`)
  const passes = await Promise.all([
    fetch(`${pod.origin}/api/realtime/token`, {
      headers: { cookie: anna.cookie, [REPORT_HEADER]: 'tab_seconds visible=100;marks idle=2' },
    }),
    askPass(pod, ''),
  ])
  expect(passes.map(({ status }) => status)).toEqual([200, 401])
  const pass: RealtimePass = await passes[0].json()
  expect(Math.abs(Date.now() - pass.now!)).toBeLessThan(1000)

  /* Written a second and a half ago by the clock of the database, committed just now. */
  await database.client.begin(async (tx) => {
    await tx`update "user" set name = 'Anna M.' where id = ${anna.id}`
    await Bun.sleep(1_500)
  })
  await Bun.sleep(700)
  pod.kill('SIGTERM')
  expect(await pod.exited).toBe(0)

  expect(await grown('realtime_reads_total', { route: '/api/slow' })).toBe(9)
  expect(await grown('realtime_runs_total', { route: '/api/slow' })).toBe(9)
  expect(await grown('realtime_reads_total', { route: '/api/statement', brought: 'unknown' })).toBe(1)
  expect(await grown('realtime_run_seconds_total', { route: '/api/slow' })).toBeWithin(0.85, 3)
  expect(await grown('realtime_run_database_seconds_total', { route: '/api/slow' })).toBeLessThan(0.05)
  expect(await grown('realtime_run_database_seconds_total', { route: '/api/statement' })).toBeWithin(0.19, 1)
  expect(await grown('realtime_line_wait_seconds_count', { line: 'usual' })).toBeWithin(12, 17)
  /* Nothing holds a crowded machine from above. */
  expect(await grown('realtime_line_wait_seconds_sum')).toBeWithin(0.8, 5)
  expect(await grown('realtime_line_wait_seconds_bucket', { le: '0.1' })).toBeWithin(1, 11)
  const busy = await grown('realtime_line_busy_seconds_total', { line: 'usual' })
  expect(busy).toBeWithin(1.05, 5)
  expect(await grown('realtime_line_place_seconds_total', { line: 'usual' })).toBeGreaterThan(busy)
  expect(await grown('realtime_answers_total', { how: 'whole' })).toBe(10)
  expect(await grown('realtime_passes_total', { of: 'connection', result: 'given' })).toBe(1)
  expect(await grown('realtime_passes_total', { result: 'refused' })).toBe(1)
  expect(await grown('realtime_tab_seconds_total', { state: 'visible' })).toBe(100)
  expect(await grown('realtime_marks_total', { outcome: 'idle' })).toBe(2)
  expect(await grown('realtime_changes_total', { table: 'user' })).toBe(1)
  expect(await grown('realtime_fresh_seconds_bucket', { stage: 'told', le: '3' })).toBeGreaterThan(
    await grown('realtime_fresh_seconds_bucket', { stage: 'told', le: '1.5' }),
  )
})
