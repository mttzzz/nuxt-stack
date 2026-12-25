import { tokenOf } from './body.ts'
import { openJournal } from './journal.ts'
import type { AccessRecords } from './records.ts'
import { type ApiRoute, apiRoutes, CATCH_ALL, covers, keyOf, routeEntries } from './routes.ts'
import { GUEST, type Shot, type Walk, walk } from './walk.ts'

export type { AccessRecords } from './records.ts'

export interface AccessPerson {
  id: string
  cookie: string
  /** Чужое, которое этой роли положено видеть: ярлыки из `records`. */
  reads?: readonly string[]
  /** Чужое, которое ей положено менять, а значит, и видеть. */
  writes?: readonly string[]
}

/** A button is a route, or a route with the fields the button stands for. */
export type AccessButton = string | { route: string; body: Readonly<Record<string, unknown>> }

/** Ключи — метод и маршрут сборки, как в `guestAccess`: `'GET /api/clients/:id'`, `'* /api/internal/**'`. */
export interface AccessTableOptions<Role extends string = string> {
  /** Адрес сервера тестов; сборка — та, что лежит в `.output`. */
  host: string
  /**
   * База этого сервера, вход — суперпользователем. Таблица пишет в неё и всё возвращает — и то, что рядом записал другой тест, поэтому гоняют
   * её одну.
   */
  database: string
  /** Роль → человек с ней, уже вошедший. Гость есть всегда. */
  people: Readonly<Record<Role, AccessPerson>>
  /**
   * Записи по видам: `client` — это и параметр `/clients/:id`, и поля `clientId`, `toClientId`, `clientIds`. Строка вместо записей — у такой
   * хозяина нет: статус, валюта.
   */
  records: Readonly<Record<string, string | AccessRecords>>
  /** Адреса файлов: для полей `fileUrl`, `image`, `pdfKey`. Чужой не вправе принять ни одна ручка, кто бы его ни прислал. */
  files?: AccessRecords
  /** Fields whose address is a plain link, not a stored file: `['website', 'feedbackUrl']`. */
  links?: readonly string[]
  /** Личные поля людей и роли, которые видят их у других: `{ phone: ['admin'] }`. */
  personal?: Readonly<Record<string, readonly (NoInfer<Role> | typeof GUEST)[]>>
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
  /** Тела, которые не подобрались сами: JSON, `FormData`, у чтения — параметры запроса. Так же называют ручку под ловушкой `[...all].ts`. */
  bodies?: Readonly<Record<string, unknown>>
  /** Чужое, открытое намеренно, и почему. Поле тела или личное поле — после пробела: `'GET /api/cards/:id phone'`. */
  allowed?: Readonly<Record<string, string>>
  /** Чего не звать и почему. */
  skip?: Readonly<Record<string, string>>
}

/** По строке на ручку: кого и к чему она пускает. */
function textOf(
  { results, missed, flags, unseen }: Walk,
  visitors: readonly string[],
  buttons: readonly string[],
): string {
  const nameAll = (roles: readonly string[]): string =>
    visitors.every((visitor) => roles.includes(visitor)) ? 'все' : roles.join(', ') || 'никто'

  const lines = new Map([...missed].map(([key, reason]) => [key, `не проверена: ${reason}`]))
  const endpoints = Map.groupBy(results, ({ endpoint }) => endpoint)
  for (const [{ shots, undescribed, refusal, ...route }, answers] of endpoints) {
    const rolesOf = (shot: Shot): string => {
      const own = answers.filter((answer) => answer.shot === shot && answer.isOpen !== false)
      /* Кому-то есть что показать — значит, остальным, кому ответили пустым, закрыто. */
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
    ...(unseen.length > 0 ? [`Секреты не проверены, ни один ответ не называет их записей: ${unseen.join(', ')}`] : []),
    '',
    ...[...lines].toSorted(([a], [b]) => (byRoute(a) < byRoute(b) ? -1 : 1)).map(([key, line]) => `${key} — ${line}`),
  ].join('\n')
}

/** Сверяет кнопки с их ручками; расхождение ложится к находкам. */
function checkButtons({ results, flags }: Walk, buttons: Readonly<Record<string, AccessButton>>): void {
  for (const [name, button] of Object.entries(buttons)) {
    const [key, probe] = typeof button === 'string' ? [button, undefined] : [button.route, name]
    const own = flags.filter((flag) => flag.name === name)
    if (own.length === 0) throw new Error(`buttons: признак ${name} ни в одном ответе не пришёл`)
    for (const { role, id, isShown } of own) {
      const token = tokenOf(id)
      for (const { endpoint, shot, isOpen, status, problems, ...result } of results) {
        const isAbout =
          result.role === role &&
          keyOf(endpoint) === key &&
          shot.button === probe &&
          token.test(JSON.stringify([shot.address, shot.body])) &&
          /* Anything else foreign in the request is a reason of its own to refuse. */
          shot.foreign.every(({ value }) => value === id)
        if (!isAbout || isOpen === undefined || isOpen === isShown) continue
        const text = isShown
          ? `кнопка есть (${name}), а ручка отказала: ${status}`
          : `кнопки нет (${name}), а ручка пустила`
        problems.push({ text, field: undefined })
      }
    }
  }
}

/** Ручки под ловушкой `[...all].ts` и под «любым методом»: сборка их не знает, называет проект. */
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
 * Каждая роль зовёт каждую ручку сборки под `/api/**` со своей и с чужой записью — в адресе и в полях тела. Чужое, открытое тому, кому не
 * положено, — ошибка со списком: роль, ручка, что вышло и чья запись. Возвращает таблицу, по строке на ручку: её держат в репозитории
 * снимком, и смена прав видна в диффе.
 */
export async function accessTable<Role extends string>(options: AccessTableOptions<Role>): Promise<string> {
  const { people, bodies = {}, skip = {}, buttons = {}, allowed = {} } = options
  const built = apiRoutes()
  const routes = [...built, ...namedRoutes(Object.keys(bodies), built)]
  const permits = Object.keys(allowed).map((key) => {
    const [method, path, field] = key.split(' ')
    return { key, field, entry: routeEntries('allowed', [`${method} ${path}`], routes)[0]! }
  })
  const buttonRoutes = Object.values(buttons).map((button) => (typeof button === 'string' ? button : button.route))
  for (const [option, entries] of [
    ['allowed', permits.map(({ entry }) => entry)],
    ['skip', routeEntries('skip', Object.keys(skip), routes)],
    ['buttons', routeEntries('buttons', buttonRoutes, routes)],
    ['self', routeEntries('self', options.self ?? [], routes)],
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
    for (const { text, field, isSecret } of problems) {
      const permit = permits.find((candidate) => covers(candidate.entry, endpoint) && candidate.field === field)
      if (permit) used.add(permit.key)
      else lines.add(`${role}: ${keyOf(endpoint)}${shot.title && !isSecret ? ` (${shot.title})` : ''} — ${text}`)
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
