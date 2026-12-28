import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq, inArray } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { H3 } from 'nitro/h3'
import postgres from 'postgres'

import { defineAbility } from '../../src/access/index.ts'
import { defineAuthenticatedEventHandler, defineSessionPlugin } from '../../src/access/server/index.ts'
import { defineAvatars } from '../../src/avatars/index.ts'
import { avatarsSchema } from '../../src/avatars/migrate.ts'
import { ROUTES as AVATAR_ROUTES } from '../../src/avatars/route-table.ts'
import { defineRealtime } from '../../src/realtime/index.ts'
import { REALTIME_ROUTE, ROUTES as REALTIME_ROUTES } from '../../src/realtime/route-table.ts'
import { createStorage } from '../../src/storage/index.ts'
import { defineTelegramLink } from '../../src/telegram/link/index.ts'
import { telegramSchema } from '../../src/telegram/link/migrate.ts'
import { ROUTES as TELEGRAM_ROUTES } from '../../src/telegram/link/route-table.ts'
import { accessTable, type AccessTableOptions } from '../../src/test/access/index.ts'
import { provideBuild } from '../../src/voice/core.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { ROUTES as VOICE_ROUTES } from '../../src/voice/route-table.ts'
import { defineVoice } from '../../src/voice/server.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { redirectBotApi, startBotApi } from '../telegram/fake-bot-api.ts'

/* A PORTAL WITH THE PACKAGE'S PARTS: the real routes of `/avatars`, `/realtime`, `/telegram/link` and `/voice` over their real tables. The table is given the people and the
   records of people, and nothing about a single route. */

setDefaultTimeout(60_000)

const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  role: text('role').notNull(),
  image: text('image'),
})

const PERMISSIONS: Readonly<Record<string, string[]>> = {
  support: ['answers'],
  team: ['answers', 'pictures'],
  admin: ['answers', 'pictures', 'admin'],
}

const cwd = process.cwd()
let dir: string
let database: TestDatabase
let pool: postgres.Sql
let db: PostgresJsDatabase
/* The bot of the portal writes to a Bot API of the test's own. */
const api = startBotApi()
const redirect = redirectBotApi(api.origin)

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'access-parts-'))
  await mkdir(join(dir, '.output'))
  database = await openTestDatabase(122)
  await database.client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_avatars, nuxt_stack_telegram, nuxt_stack_voice, nuxt_stack_uploads, nuxt_stack_operations cascade;
    drop table if exists users, sessions cascade;
    create table users (id text primary key, name text not null, email text not null, role text not null, image text);
    create table sessions (id text primary key, user_id text not null references users on delete cascade);
    insert into users (id, name, email, role) values
      ('u-member', 'Участник', 'member@example.com', 'member'),
      ('u-support', 'Поддержка', 'support@example.com', 'support'),
      ('u-team', 'Из команды', 'team@example.com', 'team'),
      ('u-admin', 'Администратор', 'admin@example.com', 'admin'),
      ('u-colleague', 'Сосед', 'colleague@example.com', 'member'),
      ('u-stranger', 'Чужой', 'stranger@example.com', 'member');
    insert into sessions (id, user_id) values ('s-member', 'u-member'), ('s-support', 'u-support'), ('s-team', 'u-team'), ('s-admin', 'u-admin');
  `)
  await avatarsSchema().run(database.client, () => undefined)
  await voiceSchema().run(database.client, () => undefined)
  await telegramSchema().run(database.client, () => undefined)
  /* The stand has a launch of its own open: there may be only one. */
  await database.client`
    insert into nuxt_stack_voice.announcements (version, expires_at) values ('2030.01.01-1', now() + interval '1 day')`
  pool = postgres(database.url, { max: 6, prepare: false, onnotice: () => {} })
  db = drizzle({ client: pool })
  defineSessionPlugin({
    async read(headers) {
      const id = /session=(?<id>[\w-]+)/u.exec(headers.get('cookie') ?? '')?.groups?.id ?? ''
      const [user] = await pool`select u.* from users u join sessions s on s.user_id = u.id where s.id = ${id}`
      const permissions = PERMISSIONS[String(user?.role)] ?? []
      return {
        headers: new Headers(),
        response: user ? { user: { ...user, permissions }, session: { id, token: id } } : null,
      }
    },
  })()
  const entry = { version: '2030.01.01-1', date: '2030-01-01', title: 'Новое', line: 'Новое', html: '<p>Новое</p>' }
  provideBuild({ project: 'my-app', news: [{ ...entry, for: [], answers: [] }] })
  process.chdir(dir)
})
afterAll(async () => {
  redirect.mockRestore()
  api.stop()
  process.chdir(cwd)
  await pool.end()
  await Promise.all([database.client.end(), rm(dir, { recursive: true, force: true })])
})

interface Portal {
  /** Whether the team may change a picture; the project's rule. */
  mayEdit?: (permissions: readonly string[], role: string) => boolean
}

/* The team changes anyone's picture but an administrator's, an administrator anyone's; support answers and changes none. */
const PICTURES: Required<Portal>['mayEdit'] = (permissions, role) =>
  permissions.includes('admin') || (permissions.includes('pictures') && role !== 'admin')

function createPortal({ mayEdit = PICTURES }: Portal = {}): H3 {
  const avatars = defineAvatars({
    db,
    save: (tx, owner, image) => tx.update(users).set({ image }).where(eq(users.id, owner)),
    async mayEdit(user, owner) {
      const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, owner))
      return target !== undefined && mayEdit(user.permissions, target.role)
    },
  })
  const voice = defineVoice({
    db,
    team: 'Команда портала',
    people: (ids) =>
      db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids)),
    answers: defineAbility((user) => user.permissions.includes('answers')),
    /* Addresses are signed without a request to the storage. */
    storage: createStorage(
      () => ({
        doSpacesBucket: 'my-app',
        doSpacesUrl: '127.0.0.1:1',
        doSpacesKey: 'key',
        doSpacesSecret: 'secret',
        doSpacesForcePathStyle: true,
      }),
      { acl: 'public-read' },
    ),
  })
  const telegram = defineTelegramLink({ db, bot: () => ({ token: 'token-of-a-test', name: 'my_portal_bot' }) })
  const realtime = defineRealtime({ items: { client: (user, id) => id === user.id } })
  const app = new H3({ silent: true })
  for (const [method, path, name] of REALTIME_ROUTES) app.on(method, REALTIME_ROUTE + path, realtime.routes[name])
  for (const [method, path, name] of AVATAR_ROUTES) app.on(method, `/api/avatars${path}`, avatars.routes[name])
  for (const [method, path, name] of TELEGRAM_ROUTES) app.on(method, `/api/telegram/link${path}`, telegram.routes[name])
  for (const [method, path, name] of VOICE_ROUTES) app.on(method, `/api/voice${path}`, voice.routes[name])
  return app
}

const PEOPLE = {
  member: { id: 'u-member', cookie: 'session=s-member' },
  support: { id: 'u-support', cookie: 'session=s-support' },
  team: { id: 'u-team', cookie: 'session=s-team', writes: ['foreign'] },
  admin: { id: 'u-admin', cookie: 'session=s-admin', writes: ['foreign', 'an administrator'] },
} satisfies AccessTableOptions['people']
const RECORDS = {
  /* People stand in other kinds too; a part's `:owner` takes those of `user`. */
  approver: { own: 'u-colleague', foreign: 'u-stranger' },
  user: { own: 'u-colleague', foreign: 'u-stranger', 'an administrator': 'u-admin' },
}

type Setup = Partial<Omit<AccessTableOptions, 'host' | 'database'>>

async function tableOf(app: H3, setup: Setup = {}): Promise<string> {
  /* What `stack.access` writes in a build. */
  const routes = app['~routes'].map(({ route, method }) => ({ route, method: method || undefined }))
  await writeFile(join(dir, '.output/server-routes.json'), JSON.stringify(routes))
  using server = Bun.serve({ port: 0, fetch: (request) => app.fetch(request) })
  return await accessTable({
    host: server.url.origin,
    database: database.url,
    people: PEOPLE,
    records: RECORDS,
    ...setup,
  })
}

async function problemsOf(app: H3, setup: Setup = {}): Promise<string[]> {
  const { message } = await tableOf(app, setup).then(
    () => new Error(''),
    (error: Error) => error,
  )
  return message
    .split('\n')
    .slice(1, -1)
    .map((line) => line.trim())
}

test('every route of the parts is called with nothing written about it, and nothing is found', async () => {
  const table = await tableOf(createPortal())
  expect(table.split('\n').filter((line) => / — .*(?:not checked|not described|no valid request)/u.test(line))).toEqual(
    [
      'POST /api/realtime/item — not checked: whose records may be joined is said by `items` of the project: a body of its own in `bodies`, and a test of the rule',
      'POST /api/telegram/link/webhook — not checked: Telegram alone calls it, with a secret header: the tests of `/telegram/link` cover it',
      'PUT /api/voice/relay — not checked: takes only an upload its caller has just got a ticket for: the tests of `/voice` cover it',
    ],
  )
  expect(table).toContain('DELETE /api/telegram/link — open: member, support, team, admin')
  /* What the walk put into the parts' tables is gone, and the stand's own launch is open again. */
  const [left] = await database.client`
    select (select count(*) from nuxt_stack_avatars.images)::int as pictures,
      (select count(*) from nuxt_stack_voice.messages)::int as messages,
      (select count(*) from nuxt_stack_telegram.links)::int as chats,
      (select array_agg(version) from nuxt_stack_voice.announcements where ended_at is null) as open`
  expect(left).toEqual({ pictures: 0, messages: 0, chats: 0, open: ['2030.01.01-1'] })
  expect(table).toMatchInlineSnapshot(`
    "Endpoints 30, not checked 3, without a valid request 0, fields not described 0

    GET /api/avatars/:file — own: member, support, team, admin
    DELETE /api/avatars/mine — open: member, support, team, admin
    PUT /api/avatars/mine — open: member, support, team, admin
    DELETE /api/avatars/of/:owner — own: team, admin; foreign: team, admin; an administrator: admin
    PUT /api/avatars/of/:owner — own: team, admin; foreign: team, admin; an administrator: admin
    POST /api/realtime/item — not checked: whose records may be joined is said by \`items\` of the project: a body of its own in \`bodies\`, and a test of the rule
    GET /api/realtime/token — open: member, support, team, admin
    DELETE /api/telegram/link — open: member, support, team, admin
    GET /api/telegram/link — open: member, support, team, admin
    POST /api/telegram/link/invite — open: member, support, team, admin
    POST /api/telegram/link/trial — open: member, support, team, admin
    POST /api/telegram/link/webhook — not checked: Telegram alone calls it, with a secret header: the tests of \`/telegram/link\` cover it
    GET /api/voice — open: member, support, team, admin
    GET /api/voice/announcements — open: support, team, admin
    POST /api/voice/announcements — open: support, team, admin
    POST /api/voice/announcements/:id/shown — own: member, support, team, admin
    POST /api/voice/announcements/:id/withdraw — own: support, team, admin
    POST /api/voice/files — open: member, support, team, admin
    GET /api/voice/files/:id — own: member, support, team, admin; foreign: support, team, admin
    GET /api/voice/inbox — open: support, team, admin
    POST /api/voice/inbox/:id/answer — own: support, team, admin
    POST /api/voice/inbox/:id/done — own: support, team, admin
    POST /api/voice/inbox/:id/take — own: support, team, admin
    GET /api/voice/messages — open: member, support, team, admin
    POST /api/voice/messages — open: member, support, team, admin
    POST /api/voice/messages/:id/replies — own: member, support, team, admin; foreign: nobody
    POST /api/voice/messages/read — open: member, support, team, admin
    GET /api/voice/news — open: member, support, team, admin
    PUT /api/voice/relay — not checked: takes only an upload its caller has just got a ticket for: the tests of \`/voice\` cover it
    POST /api/voice/seen — open: member, support, team, admin"
  `)
})

test('a picture that the wrong person may change is found, the route unmentioned', async () => {
  const lines = (role: string, method: string, label: string, change: string): string[] => [
    `✖ ${role}: ${method} /api/avatars/of/:owner (${label}) — added a row to nuxt_stack_avatars.owners`,
    `✖ ${role}: ${method} /api/avatars/of/:owner (${label}) — changed users (${change})`,
  ]
  expect(await problemsOf(createPortal({ mayEdit: () => true }))).toEqual(
    [
      ...['member', 'support'].flatMap((role) =>
        ['foreign', 'an administrator'].flatMap((label) => [
          ...lines(role, 'DELETE', label, 'same values'),
          ...lines(role, 'PUT', label, 'image'),
        ]),
      ),
      ...lines('team', 'DELETE', 'an administrator', 'same values'),
      ...lines('team', 'PUT', 'an administrator', 'image'),
    ].toSorted(),
  )
})

test('self on a route of a part: the caller stands as its person, the bytes of the body as they are', async () => {
  expect(await problemsOf(createPortal(), { self: ['PUT /api/avatars/of/:owner'] })).toEqual([
    '✖ admin: PUT /api/avatars/of/:owner (self) — let act on oneself: 200',
    '✖ team: PUT /api/avatars/of/:owner (self) — let act on oneself: 200',
  ])
})

test('what the project writes about a route of a part still wins', async () => {
  const table = await tableOf(createPortal(), {
    people: { ...PEOPLE, admin: { ...PEOPLE.admin, writes: [...PEOPLE.admin.writes, 'a team member'] } },
    params: { 'PUT /api/avatars/of/:owner': { owner: { 'a team member': 'u-team' } } },
    bodies: {
      'POST /api/voice/messages': { text: '', page: 'Раздел', path: '/', context: [], files: [] },
      'PUT /api/voice/relay': new Blob(['x'], { type: 'text/plain' }),
    },
    skip: { 'GET /api/voice/news': 'read by eye' },
  })
  expect(table).toMatch(/\nPUT \/api\/avatars\/of\/:owner — .*a team member/u)
  expect(table).toContain(
    '\nPOST /api/voice/messages — open: member?400, support?400, team?400, admin?400; no valid request: 400 "Напишите текст или приложите файл"\n',
  )
  expect(table).toMatch(/\nPUT \/api\/voice\/relay — .*no valid request/u)
  expect(table).toContain('\nGET /api/voice/news — not checked: read by eye\n')
})

test("without records of `user` the people are the first kind with one's own and another's", async () => {
  const records = { reviewer: 'u-colleague', member: { own: 'u-colleague', foreign: 'u-stranger' } }
  expect(await tableOf(createPortal(), { records })).toContain(
    '\nPUT /api/avatars/of/:owner — own: team, admin; foreign: team, admin\n',
  )
})

/* A portal that had pictures of its own before the part, at the same paths. */
test('routes of the project at the paths of a part are its own: the part is all of them and its schema', async () => {
  const own = defineAuthenticatedEventHandler(() => ({ isDone: true }))
  const fileOnly = new H3({ silent: true }).get('/api/avatars/:file', own).get('/api/me', own)
  expect(await tableOf(fileOnly)).toContain(
    '\nGET /api/avatars/:file — not checked: record not described: /api/avatars/:file\n',
  )
  await database.client`drop schema nuxt_stack_avatars cascade`
  const same = new H3({ silent: true }).get('/api/me', own)
  for (const [method, path] of AVATAR_ROUTES) same.on(method, `/api/avatars${path}`, own)
  expect(await tableOf(same)).toContain(
    '\nPUT /api/avatars/of/:owner — not checked: record not described: /api/avatars/of/:owner\n',
  )
})
