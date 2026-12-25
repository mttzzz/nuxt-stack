import { tokenOf } from './body.ts'
import { openJournal } from './journal.ts'
import type { AccessRecords } from './records.ts'
import { type ApiRoute, apiRoutes, CATCH_ALL, covers, keyOf, routeEntries } from './routes.ts'
import { GUEST, type Shot, type Walk, walk } from './walk.ts'

export type { AccessRecords } from './records.ts'

export interface AccessPerson {
  id: string
  cookie: string
  /** Others' data that this role is supposed to see: labels from `records`. */
  reads?: readonly string[]
  /** Others' data that this role is supposed to change, and therefore to see as well. */
  writes?: readonly string[]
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
  /** People's personal fields and the roles that see them on others: `{ phone: ['admin'] }`. */
  personal?: Readonly<Record<string, readonly (NoInfer<Role> | typeof GUEST)[]>>
  /** Признак, который приходит с записью и показывает кнопку, → ручка этой кнопки: `{ canBan: 'POST /api/users/:id/ban' }`. */
  buttons?: Readonly<Record<string, string>>
  /** Bodies not derived automatically: JSON, `FormData`, query params for reads.
   * Also how a route under the `[...all].ts` catch-all is named. */
  bodies?: Readonly<Record<string, unknown>>
  /** Others' data deliberately left open, and why. A body field or personal field goes after a space: `'GET /api/cards/:id phone'`. */
  allowed?: Readonly<Record<string, string>>
  /** What not to call, and why. */
  skip?: Readonly<Record<string, string>>
}

/** One line per route: whom it lets in and to what. */
function textOf({ results, missed, flags }: Walk, visitors: readonly string[], buttons: readonly string[]): string {
  const nameAll = (roles: readonly string[]): string =>
    visitors.every((visitor) => roles.includes(visitor)) ? 'все' : roles.join(', ') || 'никто'

  const lines = new Map([...missed].map(([key, reason]) => [key, `не проверена: ${reason}`]))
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
      ...[...seen].map(([what, who]) => ({
        title: `в ответе ${what}`,
        roles: nameAll([...new Set(who.map(({ role }) => role))]),
      })),
    ]
    lines.set(
      keyOf(route),
      [
        `${first.address === route.route ? 'пускает' : 'своя'}: ${rolesOf(first)}`,
        ...[...Map.groupBy(items, ({ roles }) => roles)].map(
          ([roles, group]) => `${group.map(({ title }) => title).join(', ')}: ${roles}`,
        ),
        ...(undescribed.length > 0 ? [`не описано: ${undescribed.join(', ')}`] : []),
        ...(refusal === undefined ? [] : [`годный запрос не подобран: ${refusal}`]),
      ].join('; '),
    )
  }

  const asked = [...endpoints.keys()]
  const undescribed = asked.reduce((count, endpoint) => count + endpoint.undescribed.length, 0)
  const refused = asked.filter(({ refusal }) => refusal !== undefined).length
  const unknown = [...new Set(flags.map(({ name }) => name))].filter((name) => !buttons.includes(name)).toSorted()
  const byRoute = (key: string): string => key.split(' ').toReversed().join(' ')
  return [
    `Ручек ${lines.size}, не проверено ${missed.size}, без годного запроса ${refused}, полей не описано ${undescribed}`,
    ...(unknown.length > 0 ? [`Кнопки без ручки: ${unknown.join(', ')}`] : []),
    '',
    ...[...lines].toSorted(([a], [b]) => (byRoute(a) < byRoute(b) ? -1 : 1)).map(([key, line]) => `${key} — ${line}`),
  ].join('\n')
}

/** Checks buttons against their routes; a mismatch is added to the findings. */
function checkButtons({ results, flags }: Walk, buttons: Readonly<Record<string, string>>): void {
  for (const [name, key] of Object.entries(buttons)) {
    const own = flags.filter((flag) => flag.name === name)
    if (own.length === 0) throw new Error(`buttons: признак ${name} ни в одном ответе не пришёл`)
    for (const { role, id, isShown } of own) {
      const token = tokenOf(id)
      for (const { endpoint, shot, isOpen, status, problems, ...result } of results) {
        const isAbout =
          result.role === role && keyOf(endpoint) === key && token.test(JSON.stringify([shot.address, shot.body]))
        if (!isAbout || isOpen === undefined || isOpen === isShown) continue
        const text = isShown
          ? `кнопка есть (${name}), а ручка отказала: ${status}`
          : `кнопки нет (${name}), а ручка пустила`
        problems.push({ text, field: undefined })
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
    if (!isServed) throw new Error(`bodies: «${key}» — такого маршрута нет`)
    return [{ method, route }]
  })
}

/**
 * Every role calls every route of the build under `/api/**` with its own record and with another's, in the address and in the body fields.
 * Others' data open to someone not entitled to it is an error with a list: role, route, what happened and whose record. Returns a table,
 * one line per route: it is kept in the repository as a snapshot, so a change of rights shows in the diff.
 */
export async function accessTable<Role extends string>(options: AccessTableOptions<Role>): Promise<string> {
  const { people, bodies = {}, skip = {}, buttons = {}, allowed = {} } = options
  const built = apiRoutes()
  const routes = [...built, ...namedRoutes(Object.keys(bodies), built)]
  const permits = Object.keys(allowed).map((key) => {
    const [method, path, field] = key.split(' ')
    return { key, field, entry: routeEntries('allowed', [`${method} ${path}`], routes)[0]! }
  })
  for (const [option, entries] of [
    ['allowed', permits.map(({ entry }) => entry)],
    ['skip', routeEntries('skip', Object.keys(skip), routes)],
    ['buttons', routeEntries('buttons', Object.values(buttons), routes)],
  ] as const) {
    const stray = entries.find((entry) => !routes.some((route) => covers(entry, route)))
    if (stray) throw new Error(`${option}: «${stray.key}» — такого маршрута нет`)
  }

  const journal = await openJournal(options.database)
  let found: Walk
  try {
    found = await walk(options, routes, journal)
  } finally {
    await journal.close()
  }

  checkButtons(found, buttons)

  const used = new Set<string>()
  const lines = new Set<string>()
  for (const { endpoint, shot, role, problems } of found.results) {
    for (const { text, field } of problems) {
      const permit = permits.find((candidate) => covers(candidate.entry, endpoint) && candidate.field === field)
      if (permit) used.add(permit.key)
      else lines.add(`${role}: ${keyOf(endpoint)}${shot.title && ` (${shot.title})`} — ${text}`)
    }
  }
  for (const { key } of permits) {
    if (!used.has(key)) lines.add(`allowed: «${key}» — лишняя запись, чужого там никто не открыл`)
  }
  if (lines.size > 0) {
    const list = [...lines].toSorted().map((line) => `  ✖ ${line}`)
    throw new Error(`Роли открыто не то, что нужно:\n${list.join('\n')}`)
  }
  return textOf(found, [GUEST, ...Object.keys(people)], Object.keys(buttons))
}
