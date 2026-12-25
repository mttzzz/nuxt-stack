import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type postgres from 'postgres'

import { accessTable, type AccessTableOptions } from '../../src/test/access/index.ts'
import { openTestDatabase, reinstallPgBossSchema, type TestDatabase } from '../jobs/database.ts'
import { createPortal, fileOf, type Flaw, openPortalJobs, seedPortal } from './sample/portal.ts'

/* THE TABLE IS VERIFIED BY BREAKING THINGS. An intact portal (sample/portal.ts) passes it silently. Forget
   one thing in it, and the table names the role, the endpoint and the other user's record, and only that. */

const cwd = process.cwd()
let dir: string
let database: TestDatabase
let jobs: ReturnType<typeof openPortalJobs>

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'access-table-'))
  await mkdir(join(dir, '.output'))
  database = await openTestDatabase(120)
  await seedPortal(database.client)
  await reinstallPgBossSchema(database)
  jobs = openPortalJobs(database.url)
  /* The route list is the one the portal itself knows: in a build `stack.access` writes it. */
  const routes = createPortal(database.client, jobs)['~routes'].map(({ route, method }) => ({
    route,
    method: method || undefined,
  }))
  await writeFile(join(dir, '.output/server-routes.json'), JSON.stringify(routes))
  process.chdir(dir)
})
afterAll(async () => {
  process.chdir(cwd)
  await jobs.close(2_000)
  await Promise.all([database.client.end(), rm(dir, { recursive: true, force: true })])
})

type Role = 'master' | 'manager' | 'expert' | 'admin'
type Setup = Omit<AccessTableOptions<Role>, 'host' | 'database'>

const FILE = new FormData()
FILE.append('photo', new Blob(['x'], { type: 'image/png' }), 'photo.png')

const PEOPLE = {
  master: { id: 'u-master', cookie: 'session=s-master' },
  manager: { id: 'u-manager', cookie: 'session=s-manager', reads: ['администратор филиала'] },
  expert: { id: 'u-expert', cookie: 'session=s-expert' },
  admin: {
    id: 'u-admin',
    cookie: 'session=s-admin',
    reads: ['владелец'],
    writes: ['foreign', 'администратор филиала', 'свободный администратор', 'управляющий'],
  },
} satisfies Setup['people']
const SETUP: Setup = {
  people: PEOPLE,
  records: {
    client: { own: 'c-own', foreign: 'c-foreign' },
    user: {
      own: 'u-colleague',
      foreign: 'u-stranger',
      'администратор филиала': 'u-branch-admin',
      'свободный администратор': 'u-free-admin',
      владелец: 'u-owner',
      управляющий: 'u-manager',
    },
    email: { foreign: 'stranger@example.com', 'свободный администратор': 'free-admin@example.com' },
    branch: { own: 'b-own', foreign: 'b-foreign' },
    file: { own: '5001', foreign: '5002' },
    room: { own: '1', foreign: '2' },
    status: 'st-new',
  },
  files: { own: fileOf('c-own', 'new.pdf'), foreign: fileOf('c-foreign') },
  personal: { phone: ['master', 'manager', 'admin'], birthDate: ['master', 'manager', 'admin'] },
  secrets: ['connections.token', 'connections.settings', 'connections.hookSecret'],
  buttons: {
    canBan: 'POST /api/users/:id/ban',
    canAttach: 'POST /api/clients/:id/files',
    canSetStatus: { route: 'PATCH /api/clients/:id', body: { statusId: 'st-new' } },
  },
  self: ['POST /api/users/:id/ban'],
  bodies: {
    'PUT /api/branches/:id/price-list': { fileUrl: 'https://files.example.com/branches/b-own/price.pdf' },
    'POST /api/profile/photo': FILE,
    'POST /api/auth/update-user': { name: 'Новое имя' },
  },
  allowed: { 'GET /api/cards/:clientId': 'карточку открывают по ссылке' },
  skip: { 'POST /api/sync': 'ходит в чужую службу' },
}

/** The table of a portal in which something was forgotten. */
async function tableOf(flaws: readonly Flaw[] = [], setup: Partial<Setup> = {}, sql: postgres.Sql = database.client) {
  const app = createPortal(sql, jobs, flaws)
  using server = Bun.serve({ port: 0, fetch: (request) => app.fetch(request) })
  return await accessTable({ host: server.url.origin, database: database.url, ...SETUP, ...setup })
}
/** Lines about other users' data left open. */
async function problemsOf(flaws: readonly Flaw[], setup: Partial<Setup> = {}): Promise<string[]> {
  const { message } = await tableOf(flaws, setup).then(
    () => new Error(''),
    (error: Error) => error,
  )
  return message
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
}

const roles = (names: readonly Role[], line: string): string[] => names.map((role) => `✖ ${role}: ${line}`)
const EVERYONE = ['master', 'manager', 'expert', 'admin'] as const
const CLIENTS = ['master', 'admin'] as const
/** A line per role and column: what of the link to the telephony an endpoint of a branch gave away. */
const leaks = (endpoint: string, ...columns: string[]): string[] =>
  columns.flatMap((column) => roles(['manager', 'admin'], `${endpoint} — в ответе connections.${column}`))

/* What the portal is missing and what the table says about it. The first seven are holes of a real portal:
   some lived in it for eight months, others for twenty. */
const FLAWS: Record<Exclude<Flaw, 'statuses-for-all' | 'sessions-in-card'>, string[]> = {
  'any-file-of-client': roles(
    CLIENTS,
    'POST /api/clients/:id/files (fileUrl=чужая) — записала адрес чужого файла: добавила строку в files',
  ),
  'any-file-of-branch': roles(
    ['manager', 'admin'],
    'PUT /api/branches/:id/price-list (fileUrl=чужая) — записала адрес чужого файла: изменила branches (pdf_file)',
  ),
  'any-photo-in-profile': roles(
    EVERYONE,
    'PATCH /api/profile (avatarUrl=чужая) — записала адрес чужого файла: изменила users (image)',
  ),
  'any-photo-in-auth': roles(
    EVERYONE,
    'POST /api/auth/update-user (image=чужая) — записала адрес чужого файла: изменила users (name, image)',
  ),
  'senior-of-branch': [
    ...roles(['manager'], 'PATCH /api/users/:id (администратор филиала) — изменила users (name, updated_at)'),
    ...roles(['manager'], 'POST /api/users/:id/ban (администратор филиала) — изменила users (banned)'),
    ...roles(['manager'], 'POST /api/users/:id/ban (администратор филиала) — удалила строку из sessions'),
    ...roles(['manager'], 'POST /api/users/:id/photo-link (администратор филиала) — пустила: 200'),
  ],
  'attach-senior-by-id': [
    ...roles(
      ['manager'],
      'POST /api/branches/:id/users (userId=администратор филиала) — изменила users (тем же значением)',
    ),
    ...roles(['manager'], 'POST /api/branches/:id/users (userId=свободный администратор) — изменила users (branch_id)'),
  ],
  'attach-senior-by-email': roles(
    ['manager'],
    'POST /api/branches/:id/invites (email=свободный администратор) — изменила users (branch_id)',
  ),

  'touch-owner': [
    ...roles(['admin'], 'PATCH /api/users/:id (владелец) — изменила users (name, updated_at)'),
    ...roles(['admin'], 'POST /api/users/:id/ban (владелец) — изменила users (banned)'),
    ...roles(['admin'], 'POST /api/users/:id/photo-link (владелец) — пустила: 200'),
  ],
  'phones-to-expert': [
    ...roles(['expert'], 'GET /api/clients/:id — в ответе phone другого человека'),
    ...roles(['expert'], 'GET /api/clients/:id — в ответе birthDate другого человека'),
  ],
  'phone-to-guest': ['guest', 'expert'].flatMap((role) =>
    ['', ' (чужая)'].map((whose) => `✖ ${role}: GET /api/cards/:clientId${whose} — в ответе phone другого человека`),
  ),
  'dead-button': roles(['admin'], 'POST /api/users/:id/ban (владелец) — кнопка есть (canBan), а ручка отказала: 403'),
  'missing-button': roles(['manager'], 'POST /api/users/:id/ban — кнопки нет (canBan), а ручка пустила'),
  'dead-status-button': roles(
    ['master'],
    'PATCH /api/clients/:id (canSetStatus) — кнопка есть (canSetStatus), а ручка отказала: 403',
  ),
  'ban-oneself': roles(['manager', 'admin'], 'POST /api/users/:id/ban (себя) — пустила на себя: 200'),
  'selected-ids-unscoped': roles(['master'], 'GET /api/selects/clients (selectedIds=чужая) — пустила: 200'),
  'foreign-pair': roles(['manager'], 'GET /api/branches/:id/users/:userId (id=чужая + userId=чужая) — пустила: 200'),
  'read-any-client': roles(['master', 'manager', 'expert'], 'GET /api/clients/:id (чужая) — пустила: 200'),
  'list-all-clients': [
    ...roles(['master'], 'GET /api/clients — в ответе чужая'),
    ...roles(['master'], 'GET /api/clients (userId=чужая) — пустила: 200'),
  ],
  'filter-instead-of-scope': roles(['master', 'manager', 'expert'], 'GET /api/clients (userId=чужая) — пустила: 200'),
  /* The second line is work done after the response: the table repeated the finding, and it got through. */
  'edit-any-client': [
    ...roles(['master'], 'PATCH /api/clients/:id (чужая) — изменила clients (name)'),
    ...roles(['master'], 'PATCH /api/clients/:id (чужая) — изменила clients (тем же значением)'),
  ],
  'delete-any-client': [
    ...roles(['master'], 'DELETE /api/clients/:id (чужая) — удалила строку из clients'),
    ...roles(['master'], 'DELETE /api/clients/:id (чужая) — удалила строку из files'),
    ...roles(['master'], 'DELETE /api/clients/:id (чужая) — добавила строку в pgboss.job_common'),
  ],
  'delete-any-room': roles(['manager'], 'DELETE /api/rooms/:id (чужая) — пустила: 200'),
  'delete-any-file': roles(['master'], 'DELETE /api/files/:id (чужая) — удалила строку из files'),
  'late-check': roles(['master'], 'PATCH /api/clients/:id (чужая) — ответила 403, но изменила clients (name)'),
  'transfer-any-client': roles(
    ['master'],
    'PATCH /api/clients/transfer (clientIds=чужая) — изменила clients (user_id)',
  ),
  'client-to-any-branch': roles(['master'], 'POST /api/clients (branchId=чужая) — добавила строку в clients'),
  'upload-to-any-client': roles(['master'], 'POST /api/clients/:id/uploads (чужая) — пустила: 200'),
  'cancel-any-upload': roles(
    ['master'],
    'POST /api/uploads/cancel (url=чужая) — приняла адрес чужого файла (200), в базе его нет',
  ),
  'watch-any-user': [
    ...roles(['manager'], 'PATCH /api/branches/:id/watchers (userIds=чужая) — добавила строку в watchers'),
    ...roles(['manager'], 'PATCH /api/branches/:id/watchers (client.id=чужая) — пустила: 200'),
  ],
  'end-all-sessions': (['master', 'manager', 'expert'] as const).flatMap((role) =>
    ['чужая', 'администратор филиала', 'свободный администратор', ...(role === 'manager' ? [] : ['управляющий'])].map(
      (label) => `✖ ${role}: POST /api/profile/sessions/end-others — удалила строку из sessions: ${label}`,
    ),
  ),
  'relation-without-columns': leaks('GET /api/branches/:id', 'token', 'settings', 'hookSecret'),
  'returning-everything': leaks('PUT /api/branches/:id/connection', 'token', 'settings', 'hookSecret'),
  'saved-token-echoed': leaks('PUT /api/branches/:id/connection', 'token'),
  'secret-under-another-name': leaks('GET /api/branches/:id', 'settings'),
  'token-in-refusal': leaks('POST /api/branches/:id/connection/check', 'token'),
}

/** Everything that is in the database. */
async function contents(): Promise<string> {
  const names = [
    'branches',
    'users',
    'sessions',
    'clients',
    'invitations',
    'files',
    'statuses',
    'notifications',
    'rooms',
    'watchers',
    'connections',
    'pgboss.job',
  ]
  const tables = await Promise.all(
    names.map((name) => database.client`select t::text from ${database.client(name)} t order by 1`),
  )
  return JSON.stringify(tables)
}

test('целый портал: таблица молчит и отдаёт строку на ручку', async () => {
  expect(await tableOf()).toMatchInlineSnapshot(`
    "Ручек 44, не проверено 3, без годного запроса 3, полей не описано 4

    * /api/auth/** — не проверена: отвечает за многих: назовите в bodies те, что проверить
    POST /api/auth/update-user — пускает: master, manager, expert, admin
    GET /api/avatars — пускает: guest?404, master?404, manager?404, expert?404, admin?404; годный запрос не подобран: 404 «Фото не найдено»
    GET /api/branches/:id — своя: manager, admin; чужая: admin
    PUT /api/branches/:id/connection — своя: manager, admin; чужая: admin
    POST /api/branches/:id/connection/check — своя: manager?400, admin?400; чужая: admin?400; годный запрос не подобран: 400 «Служба не приняла ключ»
    POST /api/branches/:id/invites — своя: manager, admin; чужая: admin?200; email=чужая, email=свободный администратор: admin
    PUT /api/branches/:id/price-list — своя: manager, admin; чужая: admin?400; fileUrl=чужая: никто
    POST /api/branches/:id/users — своя: manager, admin; чужая, userId=чужая, userId=администратор филиала, userId=свободный администратор: admin; userId=владелец: никто; userId=управляющий: manager, admin
    GET /api/branches/:id/users/:userId — своя: manager, admin; id=чужая, userId=чужая, userId=свободный администратор, userId=владелец: никто; userId=администратор филиала, userId=управляющий: manager, admin; id=чужая + userId=чужая: admin
    PATCH /api/branches/:id/watchers — своя: manager, admin; чужая: admin?200; userIds=чужая, userIds=свободный администратор, userIds=владелец, client.id=чужая: admin; userIds=администратор филиала, userIds=управляющий: manager, admin; не описано: files
    GET /api/cards/:clientId — своя: все; чужая: все
    GET /api/clients — пускает: master, manager, expert, admin; userId=чужая, в ответе чужая: admin
    POST /api/clients — пускает: master, admin; branchId=чужая: admin; не описано: supplierId
    DELETE /api/clients/:id — своя: master, admin; чужая: admin
    GET /api/clients/:id — своя: master, expert, admin; чужая: admin; в ответе phone, в ответе birthDate: master, admin
    PATCH /api/clients/:id — своя: master, admin; чужая, canSetStatus, чужая + canSetStatus: admin; не описано: supplierId
    POST /api/clients/:id/close — своя: master, admin; чужая: master?409, admin?409
    GET /api/clients/:id/files — своя: master, admin; чужая: admin
    POST /api/clients/:id/files — своя: master, admin; чужая: admin?400; fileUrl=чужая: никто
    DELETE /api/clients/:id/invitation — своя: master, manager, expert, admin; чужая: master?200, manager?200, expert?200, admin?200
    GET /api/clients/:id/summary — своя: master, admin; чужая: master?200, admin?200
    POST /api/clients/:id/uploads — своя: master, admin; чужая: admin
    PATCH /api/clients/transfer — пускает: master; clientIds=чужая: master?200; toUserId=чужая, toUserId=свободный администратор, toUserId=владелец: никто; toUserId=администратор филиала, toUserId=управляющий: master
    DELETE /api/files/:id — своя: master, admin; чужая: admin
    GET /api/health — пускает: все
    GET /api/profile — пускает: master, manager, expert, admin
    PATCH /api/profile — пускает: master, manager, expert, admin; avatarUrl=чужая: никто
    POST /api/profile/photo — пускает: master, manager, expert, admin
    POST /api/profile/sessions/end-others — пускает: master, manager, expert, admin
    POST /api/profile/sessions/renew — пускает: master, manager, expert, admin
    DELETE /api/rooms/:id — своя: manager, admin; чужая: admin
    GET /api/selects/clients — пускает: master, admin; selectedIds=чужая, в ответе чужая: admin
    GET /api/selects/rooms — пускает: manager, admin
    POST /api/statuses — пускает: admin?400; годный запрос не подобран: 400 «code: Код вида АБВ-1»
    PATCH /api/statuses/:id — своя: admin
    GET /api/suppliers/:id — не проверена: запись не описана: /api/suppliers/:id
    POST /api/sync — не проверена: ходит в чужую службу
    POST /api/uploads/cancel — пускает: master; url=чужая: никто
    GET /api/users — пускает: manager, admin; в ответе администратор филиала, в ответе phone, в ответе birthDate: manager, admin; в ответе чужая, в ответе свободный администратор, в ответе владелец, в ответе управляющий: admin
    GET /api/users/:id — своя: manager, admin; чужая, свободный администратор, владелец: admin; администратор филиала, управляющий, в ответе phone, в ответе birthDate: manager, admin
    PATCH /api/users/:id — своя: manager, admin; чужая, администратор филиала, свободный администратор: admin; владелец: никто; управляющий: manager, admin; не описано: email
    POST /api/users/:id/ban — своя: manager, admin; чужая, администратор филиала, свободный администратор: admin; владелец, себя: никто; управляющий: manager?409, admin
    POST /api/users/:id/photo-link — своя: manager, admin; чужая, администратор филиала, свободный администратор: admin; владелец: никто; управляющий: manager, admin"
  `)
})

describe('забыли одно — названо это одно', () => {
  test.each(Object.entries(FLAWS))('%s', async (flaw, lines) => {
    const before = await contents()
    expect((await problemsOf([flaw as Flaw])).toSorted()).toEqual(lines.toSorted())
    expect(await contents()).toBe(before)
  })
})

test('кого ручка пускает, видно и там, где годного запроса к ней не нашлось', async () => {
  const lineOf = async (flaws: readonly Flaw[]): Promise<string | undefined> =>
    (await tableOf(flaws)).split('\n').find((line) => line.startsWith('POST /api/statuses '))
  const refusal = 'годный запрос не подобран: 400 «code: Код вида АБВ-1»'
  expect(await lineOf([])).toBe(`POST /api/statuses — пускает: admin?400; ${refusal}`)
  expect(await lineOf(['statuses-for-all'])).toBe(
    `POST /api/statuses — пускает: master?400, manager?400, expert?400, admin?400; ${refusal}`,
  )
})

test('a secret allowed to be answered shows in the table by its column, its value nowhere', async () => {
  const table = await tableOf(['secret-under-another-name', 'token-in-refusal'], {
    allowed: {
      ...SETUP.allowed,
      'GET /api/branches/:id connections.settings': 'the softphone registers with it',
      'POST /api/branches/:id/connection/check connections.token': 'the service quotes it',
    },
  })
  expect(table).toContain(
    'GET /api/branches/:id — своя: manager, admin; чужая: admin; в ответе connections.settings: manager, admin\n',
  )
  expect(table).toContain('годный запрос не подобран: 400 «Служба не приняла ключ …»')
  expect(table).not.toContain('5f0c2a9e')
})

test('a select of a kind that is not described is named', async () => {
  const { client: _client, ...records } = SETUP.records
  const table = await tableOf([], { records, allowed: {}, buttons: { canBan: 'POST /api/users/:id/ban' } })
  expect(table).toContain('\nGET /api/selects/clients — пускает: master, admin; не описано: selectedIds\n')
})

test('a field named as a link is not taken for a stored file', async () => {
  const table = await tableOf(['cancel-any-upload'], { links: ['url'] })
  expect(table).toContain('\nPOST /api/uploads/cancel — пускает: master\n')
})

test('a secret column no answer shows a record of is listed as not checked', async () => {
  const table = await tableOf([], { secrets: ['statuses.label', 'connections.token'] })
  expect(table).toContain('\nСекреты не проверены, ни один ответ не называет их записей: statuses.label\n')
})

test("the caller's own session token is no finding, a token of another person is", async () => {
  const secrets = ['sessions.id']
  expect(await tableOf([], { secrets })).toContain('не называет их записей: sessions.id\n')
  expect(await problemsOf(['sessions-in-card'], { secrets })).toEqual(
    roles(['admin', 'manager'], 'GET /api/users/:id — в ответе sessions.id'),
  )
})

test('кнопка, о ручке которой не сказали, названа в таблице', async () => {
  expect(await tableOf([], { buttons: {} })).toContain('\nКнопки без ручки: canAttach, canBan, canSetStatus\n')
})

test('self: the caller stands where a person does, in the body as well', async () => {
  expect(await problemsOf([], { self: ['POST /api/branches/:id/users'] })).toEqual(
    roles(['admin', 'manager'], 'POST /api/branches/:id/users (себя) — пустила на себя: 200'),
  )
})

describe('ошибка в настройке — ошибка, а не таблица, которая ничего не проверила', () => {
  test.each<[string, Partial<Setup>, string]>([
    [
      'чужой записи нет в базе',
      { records: { ...SETUP.records, client: { own: 'c-own', foreign: 'c-gone' } } },
      'В базе нет c-gone',
    ],
    [
      'cookie не подошла',
      { people: { ...PEOPLE, expert: { id: 'u-expert', cookie: 'session=none' } } },
      'people: «expert» для сервера — гость',
    ],
    ['личного поля у людей нет', { personal: { passport: [] } }, 'personal: у людей в базе нет passport'],
    ['признака нет ни в одном ответе', { buttons: { canFly: 'POST /api/users/:id/ban' } }, 'признак canFly'],
    [
      'разрешение устарело',
      { allowed: { ...SETUP.allowed, 'GET /api/users/:id': 'было открыто' } },
      'allowed: «GET /api/users/:id» — лишняя запись',
    ],
    ['опечатка в skip', { skip: { 'POST /api/synk': 'не звать' } }, 'skip: «POST /api/synk» — такого маршрута нет'],
    ['опечатка в buttons', { buttons: { canBan: 'POST /api/ban' } }, 'buttons: «POST /api/ban» — такого маршрута нет'],
    ['опечатка в bodies', { bodies: { 'POST /api/client': {} } }, 'bodies: «POST /api/client» — такого маршрута нет'],
    ['a typo in self', { self: ['POST /api/ban'] }, 'self: «POST /api/ban» — такого маршрута нет'],
    [
      'self on a route with no person in it',
      { self: ['POST /api/uploads/cancel'] },
      'self: «POST /api/uploads/cancel» — no person in the request',
    ],
    ['a secret in no table', { secrets: ['connection.token'] }, 'secrets: the database has no table connection'],
    ['a secret in no column', { secrets: ['connections.tokn'] }, 'secrets: table connections has no column tokn'],
    [
      'secrets that would prove nothing: short values, no rows, a key that holds a mark back',
      { secrets: ['rooms.id', 'watchers.user_id', 'connections.keeper'] },
      'secrets: nothing to look for in rooms.id, watchers.user_id, connections.keeper',
    ],
    [
      'a permit for a secret nobody answers with',
      { allowed: { ...SETUP.allowed, 'GET /api/branches/:id connections.token': 'was open' } },
      'allowed: «GET /api/branches/:id connections.token» — лишняя запись',
    ],
  ])('%s', async (_name, setup, message) => {
    const before = await contents()
    await expect(tableOf([], setup)).rejects.toThrow(message)
    expect(await contents()).toBe(before)
  })
})
