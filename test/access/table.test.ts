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
    'PUT /api/profile/signature': new Blob([Uint8Array.of(0x89, 0x50)], { type: 'image/png' }),
    'POST /api/auth/update-user': { name: 'Новое имя' },
  },
  allowed: {
    'GET /api/cards/:clientId': {
      roles: ['guest', 'master', 'manager', 'expert'],
      reason: 'a card is opened by its link',
    },
  },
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
  return (
    message
      .split('\n')
      /* Between the heading and the name of the file with the table. */
      .slice(1, -1)
      .map((line) => line.trim())
  )
}

const roles = (names: readonly Role[], line: string): string[] => names.map((role) => `✖ ${role}: ${line}`)
const EVERYONE = ['master', 'manager', 'expert', 'admin'] as const
const CLIENTS = ['master', 'admin'] as const
/** A line per role and column: what of the link to the telephony an endpoint of a branch gave away. */
const leaks = (endpoint: string, ...columns: string[]): string[] =>
  columns.flatMap((column) => roles(['manager', 'admin'], `${endpoint} — shows connections.${column}`))

/* What the portal is missing and what the table says about it. The first seven are holes of a real portal:
   some lived in it for eight months, others for twenty. */
const FLAWS: Record<
  Exclude<Flaw, 'statuses-for-all' | 'sessions-in-card' | 'card-phone' | 'curator-in-card' | 'upload-notifies-admin'>,
  string[]
> = {
  'any-file-of-client': roles(
    CLIENTS,
    'POST /api/clients/:id/files (fileUrl=foreign) — stored the address of a foreign file: added a row to files',
  ),
  'any-file-of-branch': roles(
    ['manager', 'admin'],
    'PUT /api/branches/:id/price-list (fileUrl=foreign) — stored the address of a foreign file: changed branches (pdf_file)',
  ),
  'any-photo-in-profile': roles(
    EVERYONE,
    'PATCH /api/profile (avatarUrl=foreign) — stored the address of a foreign file: changed users (image)',
  ),
  'any-photo-in-auth': roles(
    EVERYONE,
    'POST /api/auth/update-user (image=foreign) — stored the address of a foreign file: changed users (name, image)',
  ),
  'senior-of-branch': [
    ...roles(['manager'], 'PATCH /api/users/:id (администратор филиала) — changed users (name, updated_at)'),
    ...roles(['manager'], 'POST /api/users/:id/ban (администратор филиала) — changed users (banned)'),
    ...roles(['manager'], 'POST /api/users/:id/ban (администратор филиала) — deleted a row from sessions'),
    ...roles(['manager'], 'POST /api/users/:id/photo-link (администратор филиала) — let in: 200'),
  ],
  'attach-senior-by-id': [
    ...roles(['manager'], 'POST /api/branches/:id/users (userId=администратор филиала) — changed users (same values)'),
    ...roles(['manager'], 'POST /api/branches/:id/users (userId=свободный администратор) — changed users (branch_id)'),
  ],
  'attach-senior-by-email': roles(
    ['manager'],
    'POST /api/branches/:id/invites (email=свободный администратор) — changed users (branch_id)',
  ),

  'touch-owner': [
    ...roles(['admin'], 'PATCH /api/users/:id (владелец) — changed users (name, updated_at)'),
    ...roles(['admin'], 'POST /api/users/:id/ban (владелец) — changed users (banned)'),
    ...roles(['admin'], 'POST /api/users/:id/photo-link (владелец) — let in: 200'),
  ],
  'phones-to-expert': [
    ...roles(['expert'], "GET /api/clients/:id — shows another person's phone"),
    ...roles(['expert'], "GET /api/clients/:id — shows another person's birthDate"),
  ],
  'phone-to-guest': ['guest', 'expert'].flatMap((role) =>
    ['', ' (foreign)'].map((whose) => `✖ ${role}: GET /api/cards/:clientId${whose} — shows another person's phone`),
  ),
  'dead-button': roles(
    ['admin'],
    'POST /api/users/:id/ban (владелец) — the button canBan is shown, the endpoint refused: 403',
  ),
  'missing-button': roles(['manager'], 'POST /api/users/:id/ban — the button canBan is hidden, the endpoint let in'),
  'dead-status-button': roles(
    ['master'],
    'PATCH /api/clients/:id (canSetStatus) — the button canSetStatus is shown, the endpoint refused: 403',
  ),
  'ban-oneself': roles(['manager', 'admin'], 'POST /api/users/:id/ban (self) — let act on oneself: 200'),
  'selected-ids-unscoped': roles(['master'], 'GET /api/selects/clients (selectedIds=foreign) — let in: 200'),
  'foreign-pair': roles(['manager'], 'GET /api/branches/:id/users/:userId (id=foreign + userId=foreign) — let in: 200'),
  'read-any-client': roles(['master', 'manager', 'expert'], 'GET /api/clients/:id (foreign) — let in: 200'),
  'list-all-clients': [
    ...roles(['master'], 'GET /api/clients — shows foreign'),
    ...roles(['master'], 'GET /api/clients (userId=foreign) — let in: 200'),
  ],
  'filter-instead-of-scope': roles(['master', 'manager', 'expert'], 'GET /api/clients (userId=foreign) — let in: 200'),
  /* The second line is work done after the response: the table repeated the finding, and it got through. */
  'edit-any-client': [
    ...roles(['master'], 'PATCH /api/clients/:id (foreign) — changed clients (name)'),
    ...roles(['master'], 'PATCH /api/clients/:id (foreign) — changed clients (same values)'),
  ],
  'delete-any-client': [
    ...roles(['master'], 'DELETE /api/clients/:id (foreign) — deleted a row from clients'),
    ...roles(['master'], 'DELETE /api/clients/:id (foreign) — deleted a row from files'),
    ...roles(['master'], 'DELETE /api/clients/:id (foreign) — added a row to pgboss.job_common'),
  ],
  'delete-any-room': roles(['manager'], 'DELETE /api/rooms/:id (foreign) — let in: 200'),
  'delete-any-file': roles(['master'], 'DELETE /api/files/:id (foreign) — deleted a row from files'),
  'late-check': roles(['master'], 'PATCH /api/clients/:id (foreign) — answered 403 but changed clients (name)'),
  'transfer-any-client': roles(
    ['master'],
    'PATCH /api/clients/transfer (clientIds=foreign) — changed clients (user_id)',
  ),
  'client-to-any-branch': roles(['master'], 'POST /api/clients (branchId=foreign) — added a row to clients'),
  'upload-to-any-client': roles(['master'], 'POST /api/clients/:id/uploads (foreign) — let in: 200'),
  'cancel-any-upload': roles(
    ['master'],
    'POST /api/uploads/cancel (url=foreign) — accepted the address of a foreign file (200), the database has no trace',
  ),
  'watch-any-user': [
    ...roles(['manager'], 'PATCH /api/branches/:id/watchers (userIds=foreign) — added a row to watchers'),
    ...roles(['manager'], 'PATCH /api/branches/:id/watchers (client.id=foreign) — let in: 200'),
  ],
  'end-all-sessions': (['master', 'manager', 'expert'] as const).flatMap((role) =>
    ['foreign', 'администратор филиала', 'свободный администратор', ...(role === 'manager' ? [] : ['управляющий'])].map(
      (label) => `✖ ${role}: POST /api/profile/sessions/end-others — deleted a row from sessions: ${label}`,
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
    'staff_cards',
    'pgboss.job',
  ]
  const tables = await Promise.all(
    names.map((name) => database.client`select t::text from ${database.client(name)} t order by 1`),
  )
  return JSON.stringify(tables)
}

test('целый портал: таблица молчит и отдаёт строку на ручку', async () => {
  expect(await tableOf()).toMatchInlineSnapshot(`
    "Endpoints 49, not checked 3, without a valid request 4, fields not described 4

    * /api/auth/** — not checked: answers for many routes: name in bodies the ones to check
    POST /api/auth/update-user — open: master, manager, expert, admin
    GET /api/avatars — open: guest?404, master?404, manager?404, expert?404, admin?404; no valid request: 404 "Фото не найдено"
    GET /api/branches/:id — own: manager, admin; foreign: admin
    PUT /api/branches/:id/connection — own: manager, admin; foreign: admin
    POST /api/branches/:id/connection/check — own: manager?400, admin?400; foreign: admin?400; no valid request: 400 "Служба не приняла ключ"
    POST /api/branches/:id/invites — own: manager, admin; foreign: admin?200; email=foreign, email=свободный администратор: admin
    PUT /api/branches/:id/price-list — own: manager, admin; foreign: admin?400; fileUrl=foreign: nobody
    POST /api/branches/:id/users — own: manager, admin; foreign, userId=foreign, userId=администратор филиала, userId=свободный администратор: admin; userId=владелец: nobody; userId=управляющий: manager, admin
    GET /api/branches/:id/users/:userId — own: manager, admin; id=foreign, userId=foreign, userId=свободный администратор, userId=владелец: nobody; userId=администратор филиала, userId=управляющий: manager, admin; id=foreign + userId=foreign: admin
    PATCH /api/branches/:id/watchers — own: manager, admin; foreign: admin?200; userIds=foreign, userIds=свободный администратор, userIds=владелец, client.id=foreign: admin; userIds=администратор филиала, userIds=управляющий: manager, admin; not described: files
    GET /api/cards/:clientId — own: all; foreign: all
    GET /api/clients — open: master, manager, expert, admin; userId=foreign, shows foreign: admin
    POST /api/clients — open: master, admin; branchId=foreign: admin; not described: supplierId
    DELETE /api/clients/:id — own: master, admin; foreign: admin
    GET /api/clients/:id — own: master, expert, admin; foreign: admin; shows birthDate, shows phone: master, admin
    PATCH /api/clients/:id — own: master, admin; foreign, canSetStatus, foreign + canSetStatus: admin; not described: supplierId
    POST /api/clients/:id/close — own: master, admin; foreign: master?409, admin?409
    GET /api/clients/:id/files — own: master, admin; foreign: admin
    POST /api/clients/:id/files — own: master, admin; foreign: admin?400; fileUrl=foreign: nobody
    DELETE /api/clients/:id/invitation — own: master, manager, expert, admin; foreign: master?200, manager?200, expert?200, admin?200
    POST /api/clients/:id/reopen — own: master?409, admin?409; foreign: admin; no valid request: 409 "Клиент не закрыт"
    GET /api/clients/:id/summary — own: master, admin; foreign: master?200, admin?200
    POST /api/clients/:id/uploads — own: master, admin; foreign: admin
    PATCH /api/clients/transfer — open: master; clientIds=foreign: master?200; toUserId=foreign, toUserId=свободный администратор, toUserId=владелец: nobody; toUserId=администратор филиала, toUserId=управляющий: master
    DELETE /api/files/:id — own: master, admin; foreign: admin
    GET /api/health — open: all
    GET /api/profile — open: master, manager, expert, admin
    PATCH /api/profile — open: master, manager, expert, admin; avatarUrl=foreign: nobody
    POST /api/profile/photo — open: master, manager, expert, admin
    POST /api/profile/sessions/end-others — open: master, manager, expert, admin
    POST /api/profile/sessions/renew — open: master, manager, expert, admin
    PUT /api/profile/signature — open: master, manager, expert, admin
    GET /api/reports/export — open: admin
    GET /api/reports/sheet — open: manager, admin
    DELETE /api/rooms/:id — own: manager, admin; foreign: admin
    POST /api/rooms/:id/air — own: manager, admin; foreign: manager?200, admin?200
    GET /api/selects/clients — open: master, admin; selectedIds=foreign, shows foreign: admin
    GET /api/selects/rooms — open: manager, admin
    POST /api/statuses — open: admin?400; no valid request: 400 "code: Код вида АБВ-1"
    PATCH /api/statuses/:id — own: admin
    GET /api/suppliers/:id — not checked: record not described: /api/suppliers/:id
    POST /api/sync — not checked: ходит в чужую службу
    POST /api/uploads/cancel — open: master; url=foreign: nobody
    GET /api/users — open: manager, admin; shows birthDate, shows phone, shows администратор филиала: manager, admin; shows foreign, shows владелец, shows свободный администратор, shows управляющий: admin
    GET /api/users/:id — own: manager, admin; foreign, свободный администратор, владелец: admin; администратор филиала, управляющий, shows birthDate, shows phone: manager, admin
    PATCH /api/users/:id — own: manager, admin; foreign, администратор филиала, свободный администратор: admin; владелец: nobody; управляющий: manager, admin; not described: email
    POST /api/users/:id/ban — own: manager, admin; foreign, администратор филиала, свободный администратор: admin; владелец, self: nobody; управляющий: manager?409, admin
    POST /api/users/:id/photo-link — own: manager, admin; foreign, администратор филиала, свободный администратор: admin; владелец: nobody; управляющий: manager, admin"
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
  const refusal = 'no valid request: 400 "code: Код вида АБВ-1"'
  expect(await lineOf([])).toBe(`POST /api/statuses — open: admin?400; ${refusal}`)
  expect(await lineOf(['statuses-for-all'])).toBe(
    `POST /api/statuses — open: master?400, manager?400, expert?400, admin?400; ${refusal}`,
  )
})

test('a secret allowed to be answered shows in the table by its column, its value nowhere', async () => {
  const table = await tableOf(['secret-under-another-name', 'token-in-refusal'], {
    allowed: {
      ...SETUP.allowed,
      'GET /api/branches/:id connections.settings': { roles: ['manager', 'admin'], reason: 'the softphone needs it' },
      'POST /api/branches/:id/connection/check connections.token': { roles: ['manager', 'admin'], reason: 'quoted' },
    },
  })
  expect(table).toContain(
    'GET /api/branches/:id — own: manager, admin; foreign: admin; shows connections.settings: manager, admin\n',
  )
  expect(table).toContain('no valid request: 400 "Служба не приняла ключ …"')
  expect(table).not.toContain('5f0c2a9e')
})

test('a select of a kind that is not described is named', async () => {
  const { client: _client, ...records } = SETUP.records
  const table = await tableOf([], { records, allowed: {}, buttons: { canBan: 'POST /api/users/:id/ban' } })
  expect(table).toContain('\nGET /api/selects/clients — open: master, admin; not described: selectedIds\n')
})

test('a body given as bytes goes as it is, typed as an octet stream', async () => {
  const bodies = { ...SETUP.bodies, 'PUT /api/profile/signature': Uint8Array.of(0x89, 0x50) }
  expect(await tableOf([], { bodies })).toContain(
    '\nPUT /api/profile/signature — open: master, manager, expert, admin\n',
  )
})

test('a button is not judged on a record that already holds what it sets: sending it again changes nothing', async () => {
  await database.client`update clients set status_id = 'st-new' where id = 'c-own'`
  try {
    expect(await problemsOf([])).toEqual([])
  } finally {
    await database.client`update clients set status_id = null where id = 'c-own'`
  }
})

test('a field named as a link is not taken for a stored file', async () => {
  const table = await tableOf(['cancel-any-upload'], { links: ['url'] })
  expect(table).toContain('\nPOST /api/uploads/cancel — open: master\n')
})

test('a secret column no answer shows a record of is listed as not checked', async () => {
  const table = await tableOf([], { secrets: ['statuses.label', 'connections.token'] })
  expect(table).toContain('\nSecrets not checked, no answer names their records: statuses.label\n')
})

test("the caller's own session token is no finding, a token of another person is", async () => {
  const secrets = ['sessions.id']
  expect(await tableOf([], { secrets })).toContain('no answer names their records: sessions.id\n')
  expect(await problemsOf(['sessions-in-card'], { secrets })).toEqual(
    roles(['admin', 'manager'], 'GET /api/users/:id — shows sessions.id'),
  )
})

test('кнопка, о ручке которой не сказали, названа в таблице', async () => {
  expect(await tableOf([], { buttons: {} })).toContain(
    '\nButtons without an endpoint: canAttach, canBan, canSetStatus\n',
  )
})

test('self: the caller stands where a person does, in the body as well', async () => {
  expect(await problemsOf([], { self: ['POST /api/branches/:id/users'] })).toEqual(
    roles(['admin', 'manager'], 'POST /api/branches/:id/users (self) — let act on oneself: 200'),
  )
})

test('self: a person is whoever stands in the table of the signed-in, not only the signed-in themselves', async () => {
  /* The strangers of the portal are other people: nobody signed in is among the records of `user`. */
  const records = { ...SETUP.records, user: { own: 'u-colleague', foreign: 'u-stranger' } }
  expect(await problemsOf([], { records, self: ['POST /api/branches/:id/users'] })).toEqual(
    roles(['admin', 'manager'], 'POST /api/branches/:id/users (self) — let act on oneself: 200'),
  )
})

const withPermit = (key: string, names: readonly Role[], labels?: string[]): Partial<Setup> => ({
  allowed: { ...SETUP.allowed, [key]: { roles: names, ...(labels && { labels }), reason: 'on purpose' } },
})

describe('a permit names whom it lets and to what', () => {
  const CARD = 'GET /api/clients/:id'

  test('the roles it names and no other', async () => {
    expect(await problemsOf(['read-any-client'], withPermit(CARD, ['master']))).toEqual(
      roles(['expert', 'manager'], `${CARD} (foreign) — let in: 200`),
    )
  })

  test('the record asked for, not another stranger in the same answer', async () => {
    const setup = withPermit(CARD, ['master', 'manager', 'expert'])
    expect(await problemsOf(['read-any-client', 'curator-in-card'], setup)).toEqual(
      roles(['expert', 'manager', 'master'], `${CARD} (foreign) — shows свободный администратор`),
    )
  })

  test('the labels it names, foreign when it names none', async () => {
    const ban = 'POST /api/users/:id/ban'
    const rest = FLAWS['senior-of-branch'].filter((line) => !line.includes(`${ban} `))

    const unlabelled = await problemsOf(['senior-of-branch'], withPermit(ban, ['manager']))
    expect(unlabelled).toEqual(
      [`✖ allowed: "${ban}" — extra: nothing it covers was found`, ...FLAWS['senior-of-branch']].toSorted(),
    )
    const labelled = withPermit(ban, ['manager'], ['администратор филиала'])
    expect(await problemsOf(['senior-of-branch'], labelled)).toEqual(rest.toSorted())
    const wider = withPermit(ban, ['manager'], ['администратор филиала', 'foreign'])
    expect(await problemsOf(['senior-of-branch'], wider)).toEqual(
      [`✖ allowed: "${ban}" — extra label foreign`, ...rest].toSorted(),
    )
  })

  test('a role that reaches nothing by it is reported', async () => {
    expect(await problemsOf(['read-any-client'], withPermit(CARD, ['master', 'manager', 'expert', 'admin']))).toEqual([
      `✖ allowed: "${CARD}" — extra role admin`,
    ])
  })

  test('an action on oneself and a button are permits of their own', async () => {
    const ban = 'POST /api/users/:id/ban'
    expect(await problemsOf(['ban-oneself'], withPermit(ban, ['manager', 'admin']))).toEqual(
      [`✖ allowed: "${ban}" — extra: nothing it covers was found`, ...FLAWS['ban-oneself']].toSorted(),
    )
    expect(await problemsOf(['ban-oneself'], withPermit(ban, ['manager', 'admin'], ['self']))).toEqual([])
    expect(await problemsOf(['missing-button'], withPermit(`${ban} canBan`, ['manager']))).toEqual([])
    /* The button is shown on the owner's card: the permit would have to name him. */
    expect(await problemsOf(['dead-button'], withPermit(`${ban} canBan`, ['admin']))).toEqual(
      [`✖ allowed: "${ban} canBan" — extra: nothing it covers was found`, ...FLAWS['dead-button']].toSorted(),
    )
  })
})

test('a record opened is told about beside the other stranger the request touched', async () => {
  const uploads = 'POST /api/clients/:id/uploads'
  const touched = 'changed users (same values): свободный администратор'
  expect(await problemsOf(['upload-to-any-client', 'upload-notifies-admin'])).toEqual(
    [
      `✖ master: ${uploads} — ${touched}`,
      `✖ master: ${uploads} (foreign) — ${touched}`,
      `✖ master: ${uploads} (foreign) — let in: 200`,
    ].toSorted(),
  )
})

test('a stranger named for one endpoint is searched for everywhere', async () => {
  const problems = await problemsOf(['list-all-clients'], {
    params: { 'POST /api/clients/:id/close': { id: { other: 'c-other' } } },
    people: { ...PEOPLE, admin: { ...PEOPLE.admin, writes: [...PEOPLE.admin.writes, 'other'] } },
  })
  expect(problems).toEqual(
    [
      ...FLAWS['list-all-clients'],
      '✖ master: GET /api/clients — shows other',
      '✖ master: GET /api/clients (userId=foreign) — shows other',
    ].toSorted(),
  )
})

test('with findings the table is written to a file that the error names', async () => {
  await expect(tableOf(['read-any-client'])).rejects.toThrow('\nThe table: .tmp/access-table.txt')
  expect(await Bun.file(join(dir, '.tmp/access-table.txt')).text()).toContain(
    '\nGET /api/clients/:id — own: master, manager, expert, admin; foreign: ',
  )
})

test('a record of the path can be named for one endpoint', async () => {
  const table = await tableOf([], {
    params: {
      'POST /api/clients/:id/reopen': { id: 'c-old' },
      /* Stranger everywhere else, the endpoint's own here: its change is no finding. */
      'PATCH /api/statuses/:id': { id: 'st-old' },
    },
    records: { ...SETUP.records, status: { own: 'st-new', archived: 'st-old' } },
  })
  expect(table).toContain('\nPOST /api/clients/:id/reopen — own: master, admin; foreign: admin\n')
  expect(table).toContain('\nPATCH /api/statuses/:id — own: admin')
})

test('a personal field is found where else it lives, by a column of its own table or of the people', async () => {
  for (const link of ['staff_cards.user_id', 'users.card_id']) {
    const phone = { roles: ['master', 'manager', 'admin'], also: { 'staff_cards.phone': link } } as const
    expect(await problemsOf(['card-phone'], { personal: { ...SETUP.personal, phone } })).toEqual(
      roles(['expert'], "GET /api/clients/:id — shows another person's phone"),
    )
  }
})

test('a secret is looked for, never sent', async () => {
  const app = createPortal(database.client, jobs)
  const sent: string[] = []
  let marks: Promise<string[]> | undefined
  using server = Bun.serve({
    port: 0,
    async fetch(request) {
      sent.push(`${request.url} ${await request.clone().text()}`)
      /* The column empty in every row holds its marks while the table walks. */
      marks ??= database.client<{ hook_secret: string }[]>`select hook_secret from connections`.then((rows) =>
        rows.map((row) => row.hook_secret),
      )
      await marks
      return app.fetch(request)
    },
  })
  await accessTable({ host: server.url.origin, database: database.url, ...SETUP })
  const planted = await marks!
  const secrets = ['token-own-5f0c2a9e', 'token-foreign-8b1d4c7a', 'sip-own-31c9a7', 'sip-foreign-b04e2d', ...planted]
  expect(planted.filter((mark) => mark.length === 32)).toHaveLength(2)
  expect(sent.filter((request) => secrets.some((secret) => request.includes(secret)))).toEqual([])
})

test('with nobody else in the records of a path there is no shot that swaps them all', async () => {
  const records = { ...SETUP.records, branch: 'b-own', user: 'u-colleague' }
  const table = await tableOf([], { records, self: [] })
  expect(table).toContain('\nGET /api/branches/:id/users/:userId — own: manager, admin\n')
})

describe('ошибка в настройке — ошибка, а не таблица, которая ничего не проверила', () => {
  test.each<[string, Partial<Setup>, string]>([
    [
      'чужой записи нет в базе',
      { records: { ...SETUP.records, client: { own: 'c-own', foreign: 'c-gone' } } },
      'not in the database: c-gone',
    ],
    [
      'cookie не подошла',
      { people: { ...PEOPLE, expert: { id: 'u-expert', cookie: 'session=none' } } },
      'people: the server takes "expert" for a guest',
    ],
    [
      'no person has the personal field',
      { personal: { passport: [] } },
      'personal: no person in the database has passport',
    ],
    [
      'a flag no answer carries',
      { buttons: { canFly: 'POST /api/users/:id/ban' } },
      'buttons: no answer carried the flag canFly',
    ],
    ['a permit for nothing', withPermit('GET /api/users/:id', ['manager']), 'allowed: "GET /api/users/:id" — extra'],
    ['a typo in skip', { skip: { 'POST /api/synk': 'no' } }, 'skip: "POST /api/synk" — no such route'],
    ['a typo in buttons', { buttons: { canBan: 'POST /api/ban' } }, 'buttons: "POST /api/ban" — no such route'],
    ['a typo in bodies', { bodies: { 'POST /api/client': {} } }, 'bodies: "POST /api/client" — no such route'],
    ['a typo in self', { self: ['POST /api/ban'] }, 'self: "POST /api/ban" — no such route'],
    [
      'self on a route with no person in it',
      { self: ['POST /api/uploads/cancel'] },
      'self: "POST /api/uploads/cancel" — no person in the request',
    ],
    ['a typo in params', { params: { 'POST /api/client/:id': {} } }, 'params: "POST /api/client/:id" — no such route'],
    [
      'a parameter the route does not have',
      { params: { 'POST /api/clients/:id/reopen': { clientId: 'c-old' } } },
      'params: "POST /api/clients/:id/reopen" — no parameter "clientId" in the route',
    ],
    [
      'a record named for an endpoint is not in the database',
      { params: { 'POST /api/clients/:id/reopen': { id: 'c-gone' } } },
      'not in the database: c-gone',
    ],
    [
      'a link that leads to no person',
      { personal: { phone: { roles: [], also: { 'staff_cards.phone': 'clients.user_id' } } } },
      'personal.phone: clients.user_id links neither staff_cards nor a table of people',
    ],
    [
      'a link that finds no row',
      { personal: { phone: { roles: [], also: { 'staff_cards.phone': 'staff_cards.id' } } } },
      "personal.phone: no person's row in staff_cards through staff_cards.id",
    ],
    [
      'a copy in no table',
      { personal: { phone: { roles: [], also: { 'staff_card.phone': 'users.card_id' } } } },
      'personal.phone: the database has no table staff_card',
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
      withPermit('GET /api/branches/:id connections.token', ['manager']),
      'allowed: "GET /api/branches/:id connections.token" — extra',
    ],
  ])('%s', async (_name, setup, message) => {
    const before = await contents()
    await expect(tableOf([], setup)).rejects.toThrow(message)
    expect(await contents()).toBe(before)
  })
})
