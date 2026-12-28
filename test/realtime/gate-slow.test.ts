import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'

import { integer, pgTable } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { defineRealtime, type Realtime } from '../../src/realtime/index.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { closeTabs, KEYS, openTab, REDIS, type Tab, until } from './gate-helpers.ts'

/* EVERYTHING SLOW AT ONCE: Centrifugo answers after 450 ms, one of two gates is killed, an import comes on top of ordinary changes. Two pods of
   a portal, real Postgres, the real Centrifugo; a tab does what a page does, it reads again what it was told of. */

setDefaultTimeout(120_000)

const DELAY_MS = 450
const PARTNERS = 40
const ROWS = 4_000

const claims = pgTable('slow_claims', {
  id: integer('id').primaryKey(),
  partnerId: integer('partner_id').notNull(),
  step: integer('step').notNull().default(0),
})
const tables = defineTables({
  claims: watch(claims, ['id', 'partnerId'], ({ id, partnerId }) => [
    `item/claims/${id}`,
    `group/partner-${partnerId}`,
  ]),
})

let database: TestDatabase
let kit: RealtimeKit
let slow: Bun.Server<undefined>
let requests = 0
let delayMs = 0
const gates: Bun.Subprocess[] = []
let balancer: { url: string; close: () => void }
const pods: { realtime: Realtime; client: postgres.Sql }[] = []

/** The address of the service in the cluster: it goes on naming a gate that has died. */
async function balance(ports: readonly number[]): Promise<{ url: string; close: () => void }> {
  let turn = 0
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    const gate = connect(ports[turn++ % ports.length]!, '127.0.0.1')
    for (const [end, other] of [
      [socket, gate],
      [gate, socket],
    ] as const) {
      sockets.add(end)
      end.on('error', () => other.destroy())
      end.on('close', () => {
        sockets.delete(end)
        other.destroy()
      })
    }
    socket.pipe(gate).pipe(socket)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${port}`,
    close() {
      server.close()
      for (const socket of sockets) socket.destroy()
    },
  }
}

async function startGate(): Promise<number> {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  gates.push(
    Bun.spawn([process.execPath, join(import.meta.dir, '../../src/realtime/gate/main.ts')], {
      env: {
        PORT: String(port),
        GATE_CENTRIFUGO_URL: slow.url.origin,
        GATE_CENTRIFUGO_KEY: kit.apiKey,
        GATE_TOKEN_SECRET: kit.tokenSecret,
        GATE_KEY_MY_APP: createHash('sha256').update(KEYS['my-app']).digest('hex'),
      },
      stdout: 'ignore',
      stderr: 'ignore',
    }),
  )
  await until(
    async () => (await fetch(`http://127.0.0.1:${port}/health/ready`).catch(() => undefined))?.ok ?? false,
    'шлюз',
  )
  return port
}

beforeAll(async () => {
  database = await openTestDatabase(178)
  await database.client.unsafe(`
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists slow_claims;
    create table slow_claims (id int primary key, partner_id int not null, step int not null default 0);
    insert into slow_claims select i, i % ${PARTNERS} from generate_series(1, ${ROWS}) i;`)
  await realtimeSchema({ tables }).run(database.client, () => {})
  kit = await startRealtime({ portals: KEYS, redis: REDIS })
  slow = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      requests += 1
      const answer = await fetch(kit.api + new URL(request.url).pathname, {
        method: 'POST',
        headers: { 'x-api-key': kit.apiKey },
        body: await request.text(),
      })
      const text = await answer.text()
      await Bun.sleep(delayMs)
      return new Response(text, { status: answer.status })
    },
  })
  balancer = await balance([await startGate(), await startGate()])
  process.env.REALTIME_GATE_URL = balancer.url
  process.env.REALTIME_GATE_KEY = KEYS['my-app']
  for (let at = 0; at < 2; at += 1) {
    const client = postgres(database.url, { max: 4, prepare: false, onnotice: () => {} })
    const realtime = defineRealtime<object>({ db: drizzle({ client }), tables })
    realtime.start()
    pods.push({ realtime, client })
  }
})
afterAll(async () => {
  closeTabs()
  delete process.env.REALTIME_GATE_URL
  delete process.env.REALTIME_GATE_KEY
  for (const { realtime, client } of pods) {
    await realtime.stop()
    await client.end()
  }
  balancer?.close()
  for (const gate of gates) gate.kill('SIGKILL')
  await Promise.all([slow?.stop(true), kit?.stop(), database?.client.end()])
})

interface Page {
  tab: Tab
  partner: number
  /** The sum of the steps of its partner's rows, as it was last read. */
  shown: () => number
}

const read = async (partner: number): Promise<number> => {
  const [row] = await database.client<Array<{ sum: number }>>`
    select sum(step)::int as sum from slow_claims where partner_id = ${partner}`
  return row!.sum
}

async function openPage(partner: number): Promise<Page> {
  const tab = await openTab(
    { ...kit, gate: balancer.url },
    { user: `p${partner}`, circles: ['all', `group/partner-${partner}`] },
  )
  let shown = await read(partner)
  let last = 0
  tab.client.on('publication', () => {
    const own = ++last
    /* The page merges what comes together, and a later read wins. */
    setTimeout(() => {
      if (own === last) void read(partner).then((sum) => own === last && (shown = sum))
    }, 30)
  })
  return { tab, partner, shown: () => shown }
}

test('every tab is right in the end, nobody is told the same more than twice, and slowness makes little work', async () => {
  const pages = await Promise.all(Array.from({ length: PARTNERS }, (_, partner) => openPage(partner)))
  requests = 0
  delayMs = DELAY_MS
  const { client } = database
  /* Ordinary changes, each of a row of its own: whatever names it twice has been told twice. */
  let id = 0
  const over = new AbortController()
  const ordinary = (async () => {
    while (!over.signal.aborted) {
      id += 1
      await client`update slow_claims set step = step + 1 where id = ${id}`
      await Bun.sleep(100)
    }
  })()

  const startedAt = performance.now()
  await Bun.sleep(1_500)
  await client`update slow_claims set step = step + 10`
  /* The marks are written by now, and the answer that says so is on its way. */
  await Bun.sleep(250)
  gates[0]!.kill('SIGKILL')
  await Bun.sleep(1_500)
  await client`update slow_claims set step = step + 100 where partner_id < 20`
  await Bun.sleep(2_000)
  over.abort()
  await ordinary
  const writtenMs = performance.now() - startedAt

  const wanted = await Promise.all(pages.map(({ partner }) => read(partner)))
  await until(() => pages.every((page, at) => page.shown() === wanted[at]), 'все вкладки верны', 20_000)
  const lateMs = performance.now() - startedAt - writtenMs
  await Bun.sleep(3_000)
  expect(pages.map((page) => page.shown())).toEqual(wanted)

  const times = new Map<string, number>()
  let marks = 0
  for (const { tab, partner } of pages) {
    for (const { frame } of tab.heard) {
      const ids = 'd' in frame ? (frame.d as { ids: string[] }).ids : undefined
      if (ids === undefined) marks += 1
      for (const one of ids ?? []) times.set(`${partner} ${one}`, (times.get(`${partner} ${one}`) ?? 0) + 1)
    }
  }
  const most = Math.max(...times.values())
  console.log({ changes: id, named: times.size, most, marks, requests, writtenMs, lateMs })
  expect(most).toBeLessThanOrEqual(2)
  /* The two bulks, each to everybody it concerns, and once more at most. */
  expect(marks).toBeLessThanOrEqual(2 * (PARTNERS + 20))
  expect(requests).toBeLessThan(60)
})
