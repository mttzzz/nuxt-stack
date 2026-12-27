import { join } from 'node:path'

import { namedIn, tokenOf } from './body.ts'
import { openJournal } from './journal.ts'
import type { AccessRecords } from './records.ts'
import { type ApiRoute, apiRoutes, CATCH_ALL, covers, keyOf, PATH_PARAMETER, routeEntries } from './routes.ts'
import { GUEST, type Shot, type Walk, walk } from './walk.ts'

/* With findings the table is written here: who reaches what is needed just then. */
const TABLE_FILE = '.tmp/access-table.txt'

export type { AccessRecords } from './records.ts'

export interface AccessPerson {
  id: string
  cookie: string
  /** Others' data that this role is supposed to see: labels from `records`. */
  reads?: readonly string[]
  /** Others' data that this role is supposed to change, and therefore to see as well. */
  writes?: readonly string[]
}

/** A button is a route, or a route with the fields the button stands for. */
export type AccessButton = string | { route: string; body: Readonly<Record<string, unknown>> }

/** Who sees a personal field of other people; `also` — where else a person's value of it lives. */
export type AccessPersonal<Role extends string = string> =
  | readonly (Role | typeof GUEST)[]
  | {
      roles: readonly (Role | typeof GUEST)[]
      /**
       * `'table.column'` of a copy → the column that makes a row of it a person's: one of the same table holding the person's id, or one
       * of the people's table holding the row's primary key: `{ 'crm.users.email': 'users.crm_user_id' }`.
       */
      also: Readonly<Record<string, string>>
    }

/** Something of a stranger's that is open on purpose: to whom, whose, and why. */
export interface AccessPermit<Role extends string = string> {
  /** The roles it is open to, the guest too. */
  roles: readonly (Role | typeof GUEST)[]
  /** Whose records: labels of `records` and `files`, and `self` for an action on oneself. `['foreign']` when omitted. */
  labels?: readonly string[]
  reason: string
}

/** Keys are the method and route of the build, as in `guestAccess`: `'GET /api/clients/:id'`, `'* /api/internal/**'`. */
export interface AccessTableOptions<Role extends string = string> {
  /** Address of the test server; the build is the one in `.output`. */
  host: string
  /**
   * The database of this server, logged in as superuser. The table writes to it and reverts everything, including
   * what another test wrote alongside, so it is run alone.
   */
  database: string
  /** Role → a person who has it, already logged in. A guest is always there. */
  people: Readonly<Record<Role, AccessPerson>>
  /**
   * Records by kind: `client` is both the parameter of `/clients/:id` and the fields `clientId`, `toClientId`,
   * `clientIds`. A string instead of records means this kind has no owner: status, currency.
   */
  records: Readonly<Record<string, string | AccessRecords>>
  /** File addresses: for the fields `fileUrl`, `image`, `pdfKey`. No endpoint may accept another's, whoever sends it. */
  files?: AccessRecords
  /** Fields whose address is a plain link, not a stored file: `['website', 'feedbackUrl']`. */
  links?: readonly string[]
  /** People's personal fields and the roles that see them on others: `{ phone: ['admin'] }`. */
  personal?: Readonly<Record<string, AccessPersonal<NoInfer<Role>>>>
  /**
   * A flag that comes with a record and shows a button → the route of that button: `{ canBan: 'POST /api/users/:id/ban' }`. A button that
   * is one field of a wider route names it: `{ canPromote: { route: 'PATCH /api/users/:id', body: { role: 'admin' } } }`.
   */
  buttons?: Readonly<Record<string, AccessButton>>
  /**
   * Routes nobody may call on oneself: `['POST /api/users/:id/ban']`. The table sends each one with the caller's own id where a person
   * stands and expects a refusal.
   */
  self?: readonly string[]
  /**
   * Columns whose values no answer may carry, `table.column`: `['users.password_hash', 'sip_accounts.password']`. A value is looked for
   * whatever it is called in the answer. An exception is a line of `allowed`: `'GET /api/phone sip_accounts.password'`.
   */
  secrets?: readonly string[]
  /** Bodies not derived automatically: JSON, `FormData`, bytes (a `Blob`, whose type is the `content-type`, or a `Uint8Array`), query
   * params for reads. Also how a route under the `[...all].ts` catch-all is named. The routes of the package's own parts need none. */
  bodies?: Readonly<Record<string, unknown>>
  /**
   * Records of the path for single endpoints, keyed like `bodies`, by the name of the parameter:
   * `{ 'POST /api/payments/:id/link': { id: newPayment } }`. The labels given replace the ones of the kind; a string is the own record.
   */
  params?: Readonly<Record<string, Readonly<Record<string, string | AccessRecords>>>>
  /**
   * What of a stranger's is open on purpose, keyed by the endpoint; a field — of the body, a personal one, a secret column, a button —
   * goes after a space: `'GET /api/cards/:id phone': { roles: ['master'], reason: '…' }`. A permit, or a role or a label in it, that
   * covers nothing is an error.
   */
  allowed?: Readonly<Record<string, AccessPermit<NoInfer<Role>>>>
  /** What not to call, and why. */
  skip?: Readonly<Record<string, string>>
}

/** One line per route: whom it lets in and to what. */
function textOf(
  { results, missed, flags, unseen }: Walk,
  visitors: readonly string[],
  buttons: readonly string[],
): string {
  const nameAll = (roles: readonly string[]): string =>
    visitors.every((visitor) => roles.includes(visitor)) ? 'all' : roles.join(', ') || 'nobody'

  const lines = new Map([...missed].map(([key, reason]) => [key, `not checked: ${reason}`]))
  const endpoints = Map.groupBy(results, ({ endpoint }) => endpoint)
  for (const [{ shots, undescribed, refusal, ...route }, answers] of endpoints) {
    const rolesOf = (shot: Shot): string => {
      const own = answers.filter((answer) => answer.shot === shot && answer.isOpen !== false)
      /* Someone has something shown to them, so it is closed to the others, who got an empty answer. */
      const isShown = own.some(({ isOpen }) => isOpen)
      return nameAll(
        own.flatMap(({ role, status, isOpen }) => {
          if (isOpen) return [role]
          return isShown && status < 400 ? [] : [`${role}?${status}`]
        }),
      )
    }
    const [first, ...rest] = shots
    const seen = Map.groupBy(
      answers.flatMap(({ role, ...answer }) => answer.seen.map((what) => ({ role, what }))),
      ({ what }) => what,
    )
    const items = [
      ...rest.map((shot) => ({ title: shot.title, roles: rolesOf(shot) })),
      /* By name: an answer carries them in whatever order the database gave its rows. */
      ...[...seen]
        .toSorted(([a], [b]) => (a < b ? -1 : 1))
        .map(([what, who]) => ({ title: `shows ${what}`, roles: nameAll([...new Set(who.map(({ role }) => role))]) })),
    ]
    lines.set(
      keyOf(route),
      [
        `${first.address === route.route ? 'open' : 'own'}: ${rolesOf(first)}`,
        ...[...Map.groupBy(items, ({ roles }) => roles)].map(
          ([roles, group]) => `${group.map(({ title }) => title).join(', ')}: ${roles}`,
        ),
        ...(undescribed.length > 0 ? [`not described: ${undescribed.join(', ')}`] : []),
        ...(refusal === undefined ? [] : [`no valid request: ${refusal}`]),
      ].join('; '),
    )
  }

  const asked = [...endpoints.keys()]
  const undescribed = asked.reduce((count, endpoint) => count + endpoint.undescribed.length, 0)
  const refused = asked.filter(({ refusal }) => refusal !== undefined).length
  const unknown = [...new Set(flags.map(({ name }) => name))].filter((name) => !buttons.includes(name)).toSorted()
  const byRoute = (key: string): string => key.split(' ').toReversed().join(' ')
  return [
    `Endpoints ${lines.size}, not checked ${missed.size}, without a valid request ${refused}, fields not described ${undescribed}`,
    ...(unknown.length > 0 ? [`Buttons without an endpoint: ${unknown.join(', ')}`] : []),
    ...(unseen.length > 0 ? [`Secrets not checked, no answer names their records: ${unseen.join(', ')}`] : []),
    '',
    ...[...lines].toSorted(([a], [b]) => (byRoute(a) < byRoute(b) ? -1 : 1)).map(([key, line]) => `${key} — ${line}`),
  ].join('\n')
}

/** Checks buttons against their routes; a mismatch is added to the findings. */
function checkButtons({ results, flags, settled }: Walk, buttons: Readonly<Record<string, AccessButton>>): void {
  for (const [name, button] of Object.entries(buttons)) {
    const [key, probe] = typeof button === 'string' ? [button, undefined] : [button.route, name]
    const own = flags.filter((flag) => flag.name === name)
    if (own.length === 0) throw new Error(`buttons: no answer carried the flag ${name}`)
    for (const { role, id, isShown } of own) {
      if (settled.has(`${name} ${id}`)) continue
      const token = tokenOf(id)
      for (const { endpoint, shot, isOpen, status, problems, ...result } of results) {
        const isAbout =
          result.role === role &&
          keyOf(endpoint) === key &&
          shot.button === probe &&
          token.test(namedIn(shot.address, shot.body)) &&
          /* Anything else foreign in the request is a reason of its own to refuse. */
          shot.foreign.every(({ value }) => value === id)
        if (!isAbout || isOpen === undefined || isOpen === isShown) continue
        const text = isShown
          ? `the button ${name} is shown, the endpoint refused: ${status}`
          : `the button ${name} is hidden, the endpoint let in`
        problems.push({ text, field: name, labels: shot.foreign.map(({ label }) => label) })
      }
    }
  }
}

/** Routes under the `[...all].ts` catch-all and under "any method": the build doesn't know them, the project names them. */
function namedRoutes(keys: readonly string[], routes: readonly ApiRoute[]): ApiRoute[] {
  return keys.flatMap((key) => {
    const [method = '', route = ''] = key.split(' ')
    if (routes.some((known) => keyOf(known) === key)) return []
    const isServed = routes
      .filter((known) => known.method === '*' || known.method === method)
      .some(
        (known) =>
          known.route === route ||
          (CATCH_ALL.test(known.route) && route.startsWith(known.route.replace(CATCH_ALL, ''))),
      )
    if (!isServed) throw new Error(`bodies: "${key}" — no such route`)
    return [{ method, route }]
  })
}

/**
 * Every role calls every route of the build under `/api/**` with its own record and with another's, in the address and in the body fields.
 * Others' data open to someone not entitled to it is an error with a list: role, route, what happened and whose record. Returns a table,
 * one line per route: it is kept in the repository as a snapshot, so a change of rights shows in the diff.
 */
export async function accessTable<Role extends string>(options: AccessTableOptions<Role>): Promise<string> {
  const { people, bodies = {}, skip = {}, buttons = {}, allowed = {}, params = {} } = options
  const built = apiRoutes()
  const routes = [...built, ...namedRoutes(Object.keys(bodies), built)]
  const permits = Object.entries<AccessPermit>(allowed).map(([key, permit]) => {
    const [method, path, field] = key.split(' ')
    const entry = routeEntries('allowed', [`${method} ${path}`], routes)[0]!
    return { key, field, entry, ...permit, usedRoles: new Set<string>(), usedLabels: new Set<string>() }
  })
  for (const [key, overrides] of Object.entries(params)) {
    const route = routes.find((candidate) => keyOf(candidate) === key)
    if (!route) throw new Error(`params: "${key}" — no such route`)
    const names = new Set([...route.route.matchAll(PATH_PARAMETER)].map(({ groups }) => groups?.name ?? ''))
    const stray = Object.keys(overrides).find((name) => !names.has(name))
    if (stray !== undefined) throw new Error(`params: "${key}" — no parameter "${stray}" in the route`)
  }
  const buttonRoutes = Object.values(buttons).map((button) => (typeof button === 'string' ? button : button.route))
  for (const [option, entries] of [
    ['allowed', permits.map(({ entry }) => entry)],
    ['skip', routeEntries('skip', Object.keys(skip), routes)],
    ['buttons', routeEntries('buttons', buttonRoutes, routes)],
    ['self', routeEntries('self', options.self ?? [], routes)],
  ] as const) {
    const stray = entries.find((entry) => !routes.some((route) => covers(entry, route)))
    if (stray) throw new Error(`${option}: "${stray.key}" — no such route`)
  }

  const journal = await openJournal(options.database)
  let found: Walk
  try {
    found = await walk(options, routes, journal)
  } finally {
    await journal.close()
  }

  checkButtons(found, buttons)

  const lines = new Set<string>()
  for (const { endpoint, shot, role, problems } of found.results) {
    for (const { text, field, labels, isSecret } of problems) {
      const covering = permits.filter(
        (permit) =>
          permit.field === field &&
          permit.roles.includes(role) &&
          labels.every((label) => (permit.labels ?? ['foreign']).includes(label)) &&
          covers(permit.entry, endpoint),
      )
      for (const { usedRoles, usedLabels } of covering) {
        usedRoles.add(role)
        for (const label of labels) usedLabels.add(label)
      }
      if (covering.length === 0) {
        lines.add(`${role}: ${keyOf(endpoint)}${shot.title && !isSecret ? ` (${shot.title})` : ''} — ${text}`)
      }
    }
  }
  for (const { key, roles, labels = [], usedRoles, usedLabels } of permits) {
    if (usedRoles.size === 0) {
      lines.add(`allowed: "${key}" — extra: nothing it covers was found`)
      continue
    }
    for (const role of roles) if (!usedRoles.has(role)) lines.add(`allowed: "${key}" — extra role ${role}`)
    for (const label of labels) if (!usedLabels.has(label)) lines.add(`allowed: "${key}" — extra label ${label}`)
  }
  const table = textOf(found, [GUEST, ...Object.keys(people)], Object.keys(buttons))
  if (lines.size === 0) return table
  await Bun.write(join(process.cwd(), TABLE_FILE), table)
  const list = [...lines].toSorted().map((line) => `  ✖ ${line}`)
  throw new Error(`Rights are not as declared:\n${list.join('\n')}\nThe table: ${TABLE_FILE}`)
}
