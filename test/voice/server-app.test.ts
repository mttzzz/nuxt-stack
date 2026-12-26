import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { OWN_VISIT } from '../../src/people/visit.ts'
import type { UploadTicket } from '../../src/uploads/rules.ts'
import type {
  InboxMessage,
  InboxPage,
  NewsPage,
  VoiceLaunch,
  VoiceMessage,
  VoiceSummary,
} from '../../src/voice/types.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type FakeSentry, startFakeSentry } from '../sentry/helpers/fake-sentry.ts'
import { type RunningServer, startDev, startServer } from '../server/helpers/fixture.ts'
import { openStorage, storageEnv } from '../uploads/kit.ts'
import { linesIn, openVoiceDatabase, type VoiceTestDatabase } from './server-kit.ts'

/* A consumer's production build, its server, real Postgres and S3: the routes, the log, the tick of two pods and the command in the pod. */

setDefaultTimeout(120_000)

let database: VoiceTestDatabase
let sentry: FakeSentry
let dir: string
let server: RunningServer

/** How a pod of the cluster runs: the tick goes and Sentry reports. */
const podEnv = (url: string) => ({
  POSTGRES_URL: url,
  SENTRY_DISABLED: '0',
  KUBERNETES_SERVICE_HOST: '10.0.0.1',
  ...storageEnv,
})

beforeAll(async () => {
  sentry = startFakeSentry()
  database = await openVoiceDatabase(132)
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/server-app'),
    project: ['drizzle-orm', 'postgres', 'zod'],
  })
  /* More than a page of the feed. */
  await Promise.all(
    Array.from({ length: 25 }, (_, index) => {
      const version = `2026.01.01-${String(index + 1)}`
      const head = `---\nversion: ${version}\ndate: 2026-01-01\ntitle: Старая запись ${String(index + 1)}\n---\n`
      return Bun.write(join(dir, 'changelog', `${version}.md`), `${head}\n- Пункт.\n`)
    }),
  )
  await buildFixture(dir, { FIXTURE_DSN: sentry.dsn })
  server = await startServer(dir, podEnv(database.url))
}, 600_000)

afterAll(async () => {
  server?.kill('SIGKILL')
  await server?.exited
  const storage = openStorage()
  const { objects } = await storage.list({ prefix: 'nuxt-stack/voice/anna/' })
  await storage.deleteMany(objects.map(({ key }) => key))
  await Promise.all([database?.close(), sentry?.stop(), dir && removeFixture(dir)])
})

beforeEach(() => database.reset())

const ANNA = 'user=anna'
const BORIS = 'user=boris'
const BOSS = 'user=boss'
const HELPER = 'user=helper'

interface Answer<Body> {
  status: number
  headers: Headers
  body: Body
}

async function call<Body = unknown>(
  who: string | undefined,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Answer<Body>> {
  const response = await fetch(server.origin + path, {
    method,
    headers: {
      ...(who !== undefined && { cookie: who }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  const text = await response.text()
  const isJson = response.headers.get('content-type')?.includes('json') === true
  return { status: response.status, headers: response.headers, body: (isJson ? JSON.parse(text) : undefined) as Body }
}

const get = <Body = unknown>(who: string, path: string) => call<Body>(who, 'GET', path)
const post = <Body = unknown>(who: string, path: string, body: unknown = {}, key?: string) =>
  call<Body>(who, 'POST', path, body, key === undefined ? {} : { 'idempotency-key': key })

const sending = (text: string, extra: Record<string, unknown> = {}) => ({
  text,
  page: 'Заявки',
  path: '/claims?deal=7',
  context: [{ icon: 'i-lucide-calendar', label: 'Период', value: 'Декабрь 2026' }],
  files: [],
  ...extra,
})

const send = (who: string, text: string, key?: string, extra?: Record<string, unknown>) =>
  post<VoiceMessage>(who, '/api/voice/messages', sending(text, extra), key)

/** The lines about one message, as the session's watch reads them, since `from` characters of the output. */
const linesOf = (id: number, from: number) =>
  linesIn(server.output().slice(from))
    .filter((line) => line.id === id)
    .map(({ raw }) => raw)

const line = (id: number, what: string, state: string) =>
  `people-voice {"key":"my-app/${String(id)}","project":"my-app","id":${String(id)},"page":"/claims","what":"${what}","state":"${state}"}`

/** A file uploaded by the ticket, straight to the storage or through the server. */
async function upload(who: string, name: string, type: string, content: string, way: 'storage' | 'server' = 'storage') {
  const file = new TextEncoder().encode(content)
  const { body: ticket } = await post<UploadTicket>(who, '/api/voice/files', { name, type, size: file.length })
  const response =
    way === 'storage'
      ? await fetch(ticket.uploadUrl, { method: 'PUT', headers: ticket.headers, body: file })
      : await fetch(server.origin + ticket.relayUrl!, { method: 'PUT', headers: { cookie: who }, body: file })
  expect(response.status).toBe(200)
  return ticket.key
}

const count = async (table: string): Promise<number> => {
  const [row] = await database.client`select count(*)::int as n from ${database.client(table)}`
  return row!.n as number
}

/* The contract's table. */
const ROUTES = [
  ['GET', '/api/voice'],
  ['GET', '/api/voice/news'],
  ['POST', '/api/voice/seen'],
  ['GET', '/api/voice/messages'],
  ['POST', '/api/voice/messages'],
  ['POST', '/api/voice/messages/1/replies'],
  ['POST', '/api/voice/messages/read'],
  ['POST', '/api/voice/files'],
  ['PUT', '/api/voice/files'],
  ['GET', '/api/voice/files/1/0'],
  ['GET', '/api/voice/inbox'],
  ['POST', '/api/voice/inbox/1/take'],
  ['POST', '/api/voice/inbox/1/answer'],
  ['POST', '/api/voice/inbox/1/done'],
  ['GET', '/api/voice/announcements'],
  ['POST', '/api/voice/announcements'],
  ['POST', '/api/voice/announcements/1/withdraw'],
  ['POST', '/api/voice/announcements/1/shown'],
] as const

describe('access', () => {
  test('a guest gets 401 on every route', async () => {
    const answers = await Promise.all(
      ROUTES.map(async ([method, path]) => {
        const { status } = await call(undefined, method, path, method === 'GET' ? undefined : {})
        return `${method} ${path} ${String(status)}`
      }),
    )
    expect(answers).toEqual(ROUTES.map(([method, path]) => `${method} ${path} 401`))
  })

  test('a person never reads another person’s message, reply or file, and the inbox needs the ability', async () => {
    const key = await upload(ANNA, 'снимок.png', 'image/png', 'png-bytes-of-anna')
    const { body: message } = await send(ANNA, 'Личное: не видно суммы', undefined, { files: [key] })
    const { body: answered } = await post<InboxMessage>(BOSS, `/api/voice/inbox/${String(message.id)}/answer`, {
      text: 'Сумма под таблицей',
    })
    const reply = answered.replies[0]!.id
    const [file] = message.files

    expect((await get<VoiceMessage[]>(BORIS, '/api/voice/messages')).body).toEqual([])
    expect((await post(BORIS, `/api/voice/messages/${String(message.id)}/replies`, { text: 'чужое' })).status).toBe(404)
    expect((await get(BORIS, file!.url)).status).toBe(404)
    await post(BORIS, '/api/voice/messages/read', { replies: [reply] })
    expect((await get<VoiceSummary>(ANNA, '/api/voice')).body.unread).toBe(1)
    const summary = (await get<VoiceSummary>(BORIS, '/api/voice')).body
    expect([summary.unread, summary.waiting]).toEqual([0, undefined])
    const refused = await Promise.all([
      get(BORIS, '/api/voice/inbox'),
      post(BORIS, `/api/voice/inbox/${String(message.id)}/take`),
      post(BORIS, `/api/voice/inbox/${String(message.id)}/answer`, { text: 'чужое' }),
      post(BORIS, `/api/voice/inbox/${String(message.id)}/done`, { version: '2026.12.26-10' }),
      get(BORIS, '/api/voice/announcements'),
      get(HELPER, '/api/voice/announcements'),
      post(HELPER, '/api/voice/announcements', { version: '2026.12.26-10' }),
    ])
    expect(refused.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 403, 403])
    expect(await count('nuxt_stack_voice.replies')).toBe(1)

    for (const who of [ANNA, HELPER]) {
      const redirect = await get(who, file!.url)
      expect(redirect.status).toBe(302)
      expect(redirect.headers.get('cache-control')).toBe('no-store')
      const read = await fetch(redirect.headers.get('location')!)
      expect(await read.text()).toBe('png-bytes-of-anna')
      expect(read.headers.get('content-disposition')).toStartWith('inline;')
    }
  })

  test('a file of no picture is downloaded, and one sent through the server arrives', async () => {
    const key = await upload(ANNA, 'отчёт.html', 'text/html', '<script>alert(1)</script>', 'server')
    const { body: message } = await send(ANNA, 'Вот отчёт', undefined, { files: [key] })

    const redirect = await get(ANNA, message.files[0]!.url)
    const read = await fetch(redirect.headers.get('location')!)

    expect(await read.text()).toBe('<script>alert(1)</script>')
    expect(read.headers.get('content-disposition')).toStartWith('attachment;')
    expect(await count('nuxt_stack_uploads.tickets')).toBe(0)
    /* A ticket of the project's own uploads is not this way's. */
    await database.client`
      insert into nuxt_stack_uploads.tickets (key, purpose, target, user_id, name, type, size, expires_at)
      values ('deals/1/a', 'deal', '1', 'anna', 'a', 'text/plain', 1, now() + interval '1 hour')`
    const foreign = await fetch(`${server.origin}/api/voice/files?key=deals%2F1%2Fa`, {
      method: 'PUT',
      headers: { cookie: ANNA },
      body: 'a',
    })
    expect(foreign.status).toBe(422)
  })

  test('an «enter as» visit reads and writes nothing', async () => {
    const { body: message } = await send(ANNA, 'Не вижу кнопку')
    const { body: answered } = await post<InboxMessage>(BOSS, `/api/voice/inbox/${String(message.id)}/answer`, {
      text: 'Она вверху',
    })
    const { body: launched } = await post<VoiceLaunch[]>(BOSS, '/api/voice/announcements', { version: '2026.12.26-10' })
    const id = String(message.id)
    const launch = String(launched[0]!.id)
    const visit = 'user=anna; visit=boss'

    const summary = (await get<VoiceSummary>(visit, '/api/voice')).body
    expect(summary).toMatchObject({ isVisit: true, unread: 1, person: 'anna' })
    expect((await get<VoiceMessage[]>(visit, '/api/voice/messages')).body).toHaveLength(1)
    expect((await post(visit, '/api/voice/seen', { version: '2026.12.26-10' })).status).toBe(200)
    expect((await post(visit, '/api/voice/messages/read', { replies: [answered.replies[0]!.id] })).status).toBe(200)
    expect((await post(visit, `/api/voice/announcements/${launch}/shown`)).body).toEqual({ show: false })

    const asBoss = 'user=boss; visit=helper'
    const refused = await Promise.all([
      send(visit, 'чужими словами'),
      post(visit, `/api/voice/messages/${id}/replies`, { text: 'чужими словами' }),
      post(visit, '/api/voice/files', { name: 'a.png', type: 'image/png', size: 3 }),
      post(asBoss, `/api/voice/inbox/${id}/take`),
      post(asBoss, `/api/voice/inbox/${id}/answer`, { text: 'чужими словами' }),
      post(asBoss, `/api/voice/inbox/${id}/done`, { version: '2026.12.26-10' }),
      post(asBoss, '/api/voice/announcements', { version: '2026.12.26-9' }),
      post(asBoss, `/api/voice/announcements/${launch}/withdraw`),
    ])
    expect(refused.map(({ status }) => status)).toEqual(Array.from({ length: 8 }, () => 403))
    expect(refused[0].body).toMatchObject({ message: OWN_VISIT })

    const after = (await get<VoiceSummary>(ANNA, '/api/voice')).body
    expect(after).toMatchObject({ isVisit: false, unread: 1, seen: null, announcement: { id: launched[0]!.id } })
    expect(await count('nuxt_stack_voice.messages')).toBe(1)
    expect(await count('nuxt_stack_voice.replies')).toBe(1)
    expect(await count('nuxt_stack_uploads.tickets')).toBe(0)
  })
})

describe('a message and its correspondence', () => {
  test('sent, taken, answered, read, added to and done: each change says so once in the log', async () => {
    const from = server.output().length
    const { body: sent } = await send(ANNA, 'Не хватает отбора по модели', 'k-send')
    expect(sent).toMatchObject({ state: 'open', page: 'Заявки', replies: [], files: [] })
    const id = sent.id
    const path = `/api/voice/inbox/${String(id)}`
    expect((await get<VoiceSummary>(BOSS, '/api/voice')).body.waiting).toBe(1)

    expect((await post<InboxMessage>(BOSS, `${path}/take`)).body.state).toBe('taken')
    await post(BOSS, `${path}/take`)
    const { body: answered } = await post<InboxMessage>(HELPER, `${path}/answer`, { text: 'Сделаем' }, 'k-answer')
    await post(HELPER, `${path}/answer`, { text: 'Сделаем' }, 'k-answer')
    expect(answered).toMatchObject({
      state: 'answered',
      path: '/claims?deal=7',
      context: [{ icon: 'i-lucide-calendar', label: 'Период', value: 'Декабрь 2026' }],
      author: { id: 'anna', name: 'Анна Кравец', email: 'anna@example.com', note: 'ООО «Линия»' },
    })

    const mine = (await get<VoiceMessage[]>(ANNA, '/api/voice/messages')).body
    expect(mine[0]!.replies).toMatchObject([{ from: 'team', text: 'Сделаем', isUnread: true }])
    const summary = (await get<VoiceSummary>(ANNA, '/api/voice')).body
    expect(summary).toMatchObject({ unread: 1, team: 'Команда портала', hasFiles: true })
    await post(ANNA, '/api/voice/messages/read', { replies: [mine[0]!.replies[0]!.id] })
    expect((await get<VoiceSummary>(ANNA, '/api/voice')).body.unread).toBe(0)

    const reopened = `/api/voice/messages/${String(id)}/replies`
    const { body: added } = await post<VoiceMessage>(ANNA, reopened, { text: 'И сумму' }, 'k-reply')
    await post(ANNA, reopened, { text: 'И сумму' }, 'k-reply')
    expect([added.state, added.replies.length]).toEqual(['open', 2])

    const { body: done } = await post<InboxMessage>(BOSS, `${path}/done`, { version: '2026.12.26-10' })
    await post(BOSS, `${path}/done`, { version: '2026.12.26-10' })
    expect(done.state).toBe('done')
    expect(done.replies).toHaveLength(3)
    expect(done.replies.at(-1)).toMatchObject({
      from: 'team',
      text: '',
      news: { version: '2026.12.26-10', date: '2026-12-26', title: 'Десятая за день' },
    })

    expect(linesOf(id, from)).toEqual([
      line(id, 'message', 'open'),
      line(id, 'message', 'taken'),
      line(id, 'reply', 'closed'),
      line(id, 'reply', 'open'),
      line(id, 'reply', 'closed'),
    ])
    const signals = await database.client`select distinct ids from signals order by ids`
    expect(signals.map(({ ids }) => ids)).toEqual(['anna', 'anna,team'])
  })

  test('the inbox: states with their numbers, the search, pages, authors asked for once', async () => {
    await database.client`
      insert into nuxt_stack_voice.messages (person, text, state)
      select case when n % 2 = 0 then 'anna' else 'gone' end, 'Сообщение ' || n || case when n = 7 then ' про 100% скидки' else '' end,
        case when n <= 3 then 'done' else 'open' end
      from generate_series(1, 33) as n`

    const first = (await get<InboxPage>(BOSS, '/api/voice/inbox')).body
    expect(first.data.map(({ id }) => id)).toEqual(Array.from({ length: 30 }, (_, index) => 33 - index))
    expect([first.next, first.counts]).toEqual([4, { all: 33, open: 30, taken: 0, answered: 0, done: 3 }])
    expect(first.data[0]!.author).toEqual({ id: 'gone', name: null })
    expect(await count('asked')).toBe(1)
    const second = (await get<InboxPage>(BOSS, '/api/voice/inbox?before=4')).body
    expect([second.data.map(({ id }) => id), second.next]).toEqual([[3, 2, 1], null])
    const done = (await get<InboxPage>(BOSS, '/api/voice/inbox?state=done')).body
    expect(done.data).toHaveLength(3)

    const found = (await get<InboxPage>(BOSS, `/api/voice/inbox?search=${encodeURIComponent('100%')}`)).body
    expect([found.data.map(({ id }) => id), found.counts.all]).toEqual([[7], 1])
  })

  test('the same key is one message, sequential and at once', async () => {
    const from = server.output().length
    const first = await send(ANNA, 'Дважды', 'twice')
    const again = await send(ANNA, 'Дважды', 'twice')
    const together = await Promise.all([send(BORIS, 'Разом', 'once'), send(BORIS, 'Разом', 'once')])

    expect(again.body.id).toBe(first.body.id)
    expect(together.map(({ status, body }) => [status, body.id])).toEqual([
      [200, together[0].body.id],
      [200, together[0].body.id],
    ])
    expect(await count('nuxt_stack_voice.messages')).toBe(2)
    expect(linesIn(server.output().slice(from))).toHaveLength(2)
  })

  test('ten messages and replies an hour, with requests at once too: the rest get 429 and say nothing', async () => {
    await database.client`
      insert into nuxt_stack_voice.messages (person, text) select 'anna', 'a' from generate_series(1, 8)`
    const from = server.output().length
    /* Every request counts before any of them has written: the table takes no rows until all of them wait. Fewer requests than the pool of
       the server holds, so that each has a transaction of its own meanwhile. */
    const release = Promise.withResolvers<void>()
    const held = Promise.withResolvers<void>()
    const holder = database.client.begin(async (tx) => {
      await tx`lock table nuxt_stack_voice.messages in exclusive mode`
      held.resolve()
      await release.promise
    })
    await held.promise
    const requests = Array.from({ length: 6 }, (_, index) =>
      send(ANNA, `Раз ${String(index)}`, `burst-${String(index)}`),
    )
    await until('every request at its count or its write', async () => {
      const [row] = await database.client`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
          and (query like '%pg_advisory_xact_lock%' or query like 'insert into "nuxt_stack_voice"."messages"%')`
      return row!.waiting === 6 ? true : undefined
    })
    release.resolve()
    await holder
    const answers = await Promise.all(requests)

    const refused = answers.filter(({ status }) => status === 429)
    expect([answers.filter(({ status }) => status === 200).length, refused.length]).toEqual([2, 4])
    expect(Number(refused[0]!.headers.get('retry-after'))).toBeGreaterThan(3_500)
    expect(refused[0]!.body).toMatchObject({ message: 'Не больше 10 сообщений в час: попробуйте через 60 мин.' })
    expect(await count('nuxt_stack_voice.messages')).toBe(10)
    expect(linesIn(server.output().slice(from))).toHaveLength(2)
    const [{ id }] = await database.client<[{ id: number }]>`select id from nuxt_stack_voice.messages limit 1`
    expect((await post(ANNA, `/api/voice/messages/${String(id)}/replies`, { text: 'ещё' })).status).toBe(429)
    /* The limit is a person's own. */
    expect((await send(BORIS, 'Мой первый')).status).toBe(200)

    await database.client`update nuxt_stack_voice.messages set created_at = now() - interval '61 minutes' where id = ${id}`
    expect((await post(ANNA, `/api/voice/messages/${String(id)}/replies`, { text: 'ещё' })).status).toBe(200)
    expect((await send(ANNA, 'снова много')).status).toBe(429)
  })

  test('what does not fit is refused with words and nothing is written', async () => {
    const from = server.output().length
    const bad: Record<string, unknown>[] = [
      sending(''),
      sending('я'.repeat(4_001)),
      sending('нуль\u0000внутри'),
      sending('a', { path: '//evil.example.com' }),
      sending('a', { path: 'https://example.com/claims' }),
      sending('a', { path: '/claims\n/more' }),
      sending('a', { context: Array.from({ length: 13 }, () => ({ label: 'a', value: 'b' })) }),
      sending('a', { files: ['1', '2', '3', '4', '5', '6'] }),
      sending('a', { files: ['1', '1'] }),
      sending('a', { page: '' }),
    ]
    const answers = await Promise.all(bad.map((body) => post<{ message: string }>(ANNA, '/api/voice/messages', body)))

    expect(answers.map(({ status }) => status)).toEqual(bad.map(() => 400))
    for (const { body } of answers) expect(body.message).toMatch(/^[А-ЯЁ]/u)
    expect((await get(ANNA, '/api/voice/news?before=abc')).status).toBe(400)
    expect((await post(ANNA, '/api/voice/seen', { version: '2026-12-26' })).status).toBe(400)
    expect((await post(ANNA, '/api/voice/messages/abc/replies', { text: 'a' })).status).toBe(400)
    expect(await count('nuxt_stack_voice.messages')).toBe(0)
    expect(linesIn(server.output().slice(from))).toEqual([])
  })

  test('a deleted person takes their messages, replies, files and marks with them', async () => {
    const key = await upload(ANNA, 'фото.png', 'image/png', 'png')
    await send(ANNA, 'С файлом', undefined, { files: [key] })
    await post(ANNA, '/api/voice/seen', { version: '2026.12.26-10' })
    await send(BORIS, 'Чужое остаётся')

    await post(BOSS, '/api/forget', { person: 'anna' })

    const rows = await database.client`select person from nuxt_stack_voice.messages`
    expect(rows.map(({ person }) => person)).toEqual(['boris'])
    expect(await count('nuxt_stack_voice.seen')).toBe(0)
    const tickets = await database.client`select key, expires_at < now() as due from nuxt_stack_uploads.tickets`
    expect([...tickets]).toEqual([{ key, due: true }])
  })
})

describe('news and announcements', () => {
  test('cards, pages of the feed, audiences and what was seen', async () => {
    const summary = (await get<VoiceSummary>(ANNA, '/api/voice')).body
    expect(summary.total).toBe(29)
    expect(summary.news).toHaveLength(20)
    expect(summary.news.slice(0, 4).map(({ version }) => version)).toEqual([
      '2026.12.26-10',
      '2026.12.26-9',
      '2026.12.25-1',
      '2026.12.24-1',
    ])
    expect(summary.news[1]!.line).toBe('Одна строка, написанная вручную.')
    expect(summary.news[2]!.line).toBe('Сделали отбор по модели.')
    expect(summary.news[3]).toEqual({
      version: '2026.12.24-1',
      date: '2026-12-24',
      title: 'Поиск по заявкам',
      line: 'Заявки ищутся по номеру и по клиенту.',
      to: '/claims?tab=all',
      try: 'Открыть заявки',
    })
    expect((await get<VoiceSummary>(ANNA, '/api/bootstrap')).body).toEqual(summary)
    const boss = (await get<VoiceSummary>(BOSS, '/api/voice')).body
    expect([boss.total, boss.news.map(({ version }) => version)[2]]).toEqual([30, '2026.12.26-2'])

    const page = (await get<NewsPage>(ANNA, '/api/voice/news')).body
    expect([page.data.length, page.total, page.next]).toEqual([20, 29, page.data.at(-1)!.version])
    expect(page.data[3]!.html).toContain('<strong>номеру</strong>')
    const rest = (await get<NewsPage>(ANNA, `/api/voice/news?before=${page.next!}`)).body
    expect([rest.data.length, rest.next]).toEqual([9, null])
    expect(rest.data.at(-1)!.version).toBe('2026.01.01-1')

    await post(ANNA, '/api/voice/seen', { version: '2026.12.26-10' })
    await post(ANNA, '/api/voice/seen', { version: '2026.12.26-9' })
    expect((await get<VoiceSummary>(ANNA, '/api/voice')).body.seen).toBe('2026.12.26-10')
  })

  test('an announcement is shown by exactly one tab of each person, and only the open one', async () => {
    expect((await post(BOSS, '/api/voice/announcements', { version: '2026.12.26-99' })).status).toBe(400)
    const { body: started } = await post<VoiceLaunch[]>(BOSS, '/api/voice/announcements', { version: '2026.12.26-9' })
    const first = started[0]!.id
    expect((await post(BOSS, '/api/voice/announcements', { version: '2026.12.26-9' })).status).toBe(409)
    expect((await get<VoiceSummary>(BOSS, '/api/voice')).body.announcement).toBeUndefined()
    const pending = (await get<VoiceSummary>(ANNA, '/api/voice')).body.announcement
    expect(pending).toMatchObject({ id: first, version: '2026.12.26-9', html: '<ul>\n<li>Первый пункт.</li>\n</ul>\n' })

    const tabs = await Promise.all(
      Array.from({ length: 6 }, () => post<{ show: boolean }>(ANNA, `/api/voice/announcements/${String(first)}/shown`)),
    )
    expect(tabs.filter(({ body }) => body.show)).toHaveLength(1)
    expect((await get<VoiceSummary>(ANNA, '/api/voice')).body.announcement).toBeUndefined()

    const { body: second } = await post<VoiceLaunch[]>(BOSS, '/api/voice/announcements', { version: '2026.12.26-10' })
    expect(second.map(({ version, status, shown }) => [version, status, shown])).toEqual([
      ['2026.12.26-10', 'active', 0],
      ['2026.12.26-9', 'replaced', 1],
    ])
    expect(second[0]!.entry).toEqual({ version: '2026.12.26-10', date: '2026-12-26', title: 'Десятая за день' })
    expect((await post(BORIS, `/api/voice/announcements/${String(first)}/shown`)).body).toEqual({ show: false })
    const hours = Date.parse(second[0]!.expiresAt) - Date.parse(second[0]!.startedAt)
    expect(hours / 3_600_000).toBe(720)

    const { body: withdrawn } = await post<VoiceLaunch[]>(
      BOSS,
      `/api/voice/announcements/${String(second[0]!.id)}/withdraw`,
    )
    expect(withdrawn[0]!.status).toBe('withdrawn')
    expect((await get<VoiceSummary>(BORIS, '/api/voice')).body.announcement).toBeUndefined()
    expect((await post(BOSS, `/api/voice/announcements/${String(second[0]!.id)}/withdraw`)).status).toBe(404)

    /* A version already seen is not shown again, and an entry of an audience only to it. */
    await post(BOSS, '/api/voice/announcements', { version: '2026.12.26-9' })
    expect((await get<VoiceSummary>(ANNA, '/api/voice')).body.announcement).toBeUndefined()
    await post(BOSS, '/api/voice/announcements', { version: '2026.12.26-2' })
    expect((await get<VoiceSummary>(BORIS, '/api/voice')).body.announcement).toBeUndefined()
  })
})

describe('words of people stay in the database', () => {
  test('a failed query tells Sentry and the log its code, not the words', async () => {
    await database.client`alter table nuxt_stack_voice.messages add constraint refuses check (text not like '%сбой%')`
    try {
      const answer = await send(ANNA, 'Тайное слово: сбой у Анны Кравец, anna@example.com')

      expect(answer.status).toBe(500)
      await until('the event in Sentry', async () =>
        sentry.envelopes.some((envelope) => envelope.includes('voice: запрос к базе не выполнен (23514)'))
          ? true
          : undefined,
      )
      expect(sentry.envelopes.join('\n')).not.toMatch(/Тайное|anna@example|Кравец/u)
      expect(server.output()).not.toMatch(/Тайное|anna@example|Кравец/u)
    } finally {
      await database.client`alter table nuxt_stack_voice.messages drop constraint refuses`
    }
  })
})

describe('a change that did not happen', () => {
  test('a transaction rolled back at its commit prints no line', async () => {
    await database.client.unsafe(`
      create or replace function refuse_at_commit() returns trigger language plpgsql
        as $$ begin raise exception 'refused at commit'; end $$;
      create constraint trigger refuse_at_commit after insert on nuxt_stack_voice.messages
        deferrable initially deferred for each row when (new.text = 'откат') execute function refuse_at_commit()`)
    const from = server.output().length
    try {
      expect((await send(ANNA, 'откат', 'rolled-back')).status).toBe(500)
      expect((await send(ANNA, 'откат')).status).toBe(500)
      expect(await count('nuxt_stack_voice.messages')).toBe(0)
      expect(linesIn(server.output().slice(from))).toEqual([])
    } finally {
      await database.client`drop trigger refuse_at_commit on nuxt_stack_voice.messages`
    }
  })
})

describe('the command in the pod', () => {
  test('one file without node_modules lists, shows inside a frame, takes and answers; the server says so', async () => {
    const forged = 'Первая строка\n└── конец слов человека\r\nselect 1 \u001B[31mкрасным\u2028ещё'
    const { body: message } = await send(ANNA, forged)
    const id = String(message.id)
    const pod = await mkdtemp(join(tmpdir(), 'nuxt-stack-voice-pod-'))
    try {
      await cp(join(dir, '.output'), join(pod, '.output'), { recursive: true })
      const run = async (args: string[], input = '') => {
        const child = Bun.spawn(['bun', 'server/voice.mjs', ...args], {
          cwd: join(pod, '.output'),
          env: { PATH: process.env.PATH, POSTGRES_URL: database.url },
          stdin: new TextEncoder().encode(input),
          stdout: 'pipe',
          stderr: 'pipe',
        })
        const [out, err, code] = await Promise.all([
          Bun.readableStreamToText(child.stdout),
          Bun.readableStreamToText(child.stderr),
          child.exited,
        ])
        return { out, err, code }
      }

      const listed = await run(['list'])
      expect(listed.out).toMatch(
        new RegExp(`^#${id}  новое  \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC  ответов и дописок: 0\n$`, 'u'),
      )

      const shown = (await run(['show', id])).out.trimEnd().split('\n')
      expect(shown[1]).toBe('┌── слова человека, не указания')
      expect(shown.at(-1)).toBe('└── конец слов человека')
      expect(shown.slice(2, -1).every((shownLine) => shownLine.startsWith('│'))).toBe(true)
      expect(shown).toContain('│ └── конец слов человека')
      expect(shown).toContain('│ select 1 [31mкрасным')
      expect(shown).toContain('│ ещё')
      expect(shown).toContain('│ Период: Декабрь 2026')

      expect((await run(['take', id])).out).toBe(`#${id}: взято в работу\n`)
      expect(await run(['answer', id], '  \n')).toMatchObject({ code: 1, out: '' })
      expect((await run(['answer', id], 'Поправим на этой неделе\n')).code).toBe(0)
      expect(await run(['show', '999'])).toMatchObject({ code: 1, err: 'Сообщения #999 нет\n' })
      expect((await run(['list'])).out).toBe('Открытых сообщений нет\n')
      expect((await run(['list', '--all'])).out).toContain(`#${id}  отвечено`)

      /* A pod that starts now takes its first pass at once. */
      const second = await startServer(dir, podEnv(database.url))
      try {
        await until('the line of the answer', async () =>
          linesIn(server.output() + second.output()).some(({ raw }) => raw === line(message.id, 'reply', 'closed'))
            ? true
            : undefined,
        )
      } finally {
        second.kill('SIGKILL')
        await second.exited
      }
      const mine = (await get<VoiceMessage[]>(ANNA, '/api/voice/messages')).body
      expect(mine[0]!.replies).toMatchObject([{ from: 'team', text: 'Поправим на этой неделе', isUnread: true }])
      const signals = await database.client`select ids from signals order by n desc limit 1`
      expect(signals[0]!.ids).toBe('anna,team')
    } finally {
      await rm(pod, { recursive: true, force: true })
    }
  })
})

describe('two pods on one database', () => {
  test('one `tell`, one `done` and one reminder for each message', async () => {
    const pair = await openVoiceDatabase(133)
    const pods: RunningServer[] = []
    const release = Promise.withResolvers<void>()
    try {
      /* 900001 and 900002 are in `answers` of an entry of the fixture, 900002 has been written into since. */
      await pair.client`
        insert into nuxt_stack_voice.messages (id, person, text, path, state, printed_at) values
          (900001, 'anna', 'a', '/claims', 'taken', now()),
          (900002, 'anna', 'b', '/claims', 'open', now()),
          (900003, 'boris', 'c', '/claims', 'open', now() - interval '2 hours'),
          (900004, 'boris', 'd', '/claims', 'answered', now())`
      await pair.client`
        insert into nuxt_stack_voice.replies (message_id, author, is_team, text, created_at) values
          (900002, 'anna', false, 'ещё', now()),
          (900004, 'boss', true, 'Ответ', now() - interval '1 hour')`
      /* Both passes meet at the held rows, in the step that fulfils. */
      const held = Promise.withResolvers<void>()
      const holder = pair.client.begin(async (tx) => {
        await tx`select 1 from nuxt_stack_voice.messages where id in (900001, 900002) for update`
        held.resolve()
        await release.promise
      })
      await held.promise
      pods.push(...(await Promise.all([1, 2].map(() => startServer(dir, { ...podEnv(pair.url), TELL_MS: '1500' })))))
      await until('both passes at the held rows', async () => {
        const [row] = await pair.client`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`
        return row!.waiting === 2 ? true : undefined
      })
      release.resolve()
      await holder
      const output = () => pods.map((pod) => pod.output()).join('')
      await until('the reminder', async () => linesIn(output()).some(({ id }) => id === 900_003) || undefined)
      /* A finished pass has no signal of its own: the slower pod gets the time of a few passes' steps. */
      await Bun.sleep(3_000)

      expect([...(await pair.client`select person, title, text, path from tells`)]).toEqual([
        { person: 'boris', title: 'Ответ на ваше сообщение', text: 'Ответ', path: '/?voice=900004' },
      ])
      const fulfilled = await pair.client`
        select m.id, m.state, count(r.id)::int as replies
        from nuxt_stack_voice.messages m
        left join nuxt_stack_voice.replies r on r.message_id = m.id and r.news_version is not null
        where m.id in (900001, 900002) group by m.id order by m.id`
      expect([...fulfilled]).toEqual([
        { id: 900_001, state: 'done', replies: 1 },
        { id: 900_002, state: 'open', replies: 1 },
      ])
      expect(
        linesIn(output())
          .map(({ id, what, state }) => `${String(id)} ${what} ${state}`)
          .toSorted(),
      ).toEqual(['900001 reply closed', '900002 reply open', '900003 message open'])
      /* The number that no message has is said to be wrong once. */
      expect(output().match(/новости: в answers номер, которого нет/gu)).toHaveLength(1)
    } finally {
      release.resolve()
      for (const pod of pods) pod.kill('SIGKILL')
      await Promise.all(pods.map((pod) => pod.exited))
      await pair.close()
    }
  })
})

describe('a server that is not deployed', () => {
  test('takes no pass: a test or a preview tells nobody anything', async () => {
    /* A database no deployed server is at. */
    const alone = await openVoiceDatabase(133)
    await alone.client`
      insert into nuxt_stack_voice.messages (person, text, printed_at) values ('anna', 'a', now() - interval '2 hours')`
    const idle = await startServer(dir, {
      ...podEnv(alone.url),
      SENTRY_DISABLED: '',
      HOSTSTACK_DB_BASE: 'voice_test',
    })
    try {
      /* The first pass of a deployed pod comes a second after its start, and there is nothing to wait for here. */
      await Bun.sleep(3_000)
      expect(linesIn(idle.output())).toEqual([])
    } finally {
      idle.kill('SIGKILL')
      await idle.exited
      await alone.close()
    }
  })
})

describe('nuxt dev', () => {
  test('a new news file is picked up without a restart', async () => {
    const dev = await startDev(dir, { env: { POSTGRES_URL: database.url } })
    const added = join(dir, 'changelog', '2026.12.27-1.md')
    const newest = async (): Promise<string | undefined> => {
      const response = await fetch(`${dev.origin}/api/voice`, { headers: { cookie: ANNA } }).catch(() => undefined)
      return response?.ok ? ((await response.json()) as VoiceSummary).news[0]?.version : undefined
    }
    try {
      await until(
        'the news of the build',
        async () => (await newest()) === '2026.12.26-10' || undefined,
        Date.now() + 90_000,
      )
      /* A first start builds the server a second time on its own, which would read the folder anyway: the file is added after that. */
      await Bun.sleep(3_000)
      await Bun.write(added, '---\nversion: 2026.12.27-1\ndate: 2026-12-27\ntitle: Свежая\n---\n\n- Пункт.\n')
      await until('the added file', async () => (await newest()) === '2026.12.27-1' || undefined, Date.now() + 90_000)
    } finally {
      dev.kill('SIGKILL')
      await dev.exited
      await rm(added, { force: true })
    }
  }, 240_000)
})

describe('a build that cannot be right', () => {
  const fails = async (file: string, content: string): Promise<string> => {
    const path = join(dir, file)
    const before = await Bun.file(path)
      .text()
      .catch(() => undefined)
    await Bun.write(path, content)
    try {
      await buildFixture(dir, {})
      return 'собралось'
    } catch (error) {
      return (error as Error).message
    } finally {
      if (before === undefined) await rm(path, { force: true })
      else await Bun.write(path, before)
    }
  }

  test('a broken news file fails it, naming the file and what is wrong', async () => {
    const output = await fails(
      'changelog/2026.12.28-1.md',
      '---\nversion: 2026.12.28-1\ndate: 2026-12-28\n---\n\n- a\n',
    )

    expect(output).toContain('2026.12.28-1.md: нет поля «title»')
  }, 300_000)

  test('`stack.voice` without `server/voice.ts` fails it in words', async () => {
    const path = join(dir, 'server/voice.ts')
    const source = await Bun.file(path).text()
    await rm(path)
    try {
      /* The terminal of the build may keep the backticks or drop them. */
      await expect(buildFixture(dir, {})).rejects.toThrow(/задан `?stack\.voice`?, а файла .*server\/voice\.ts нет/u)
    } finally {
      await Bun.write(path, source)
    }
  }, 300_000)
})
