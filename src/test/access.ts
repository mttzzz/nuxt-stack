import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { H3Event } from 'nitro/h3'

import { type SessionUser, sessionProblem } from '../access/index.ts'
import { SERVER_ROUTES_FILE, type ServerRoute } from '../access/server-routes.ts'
import { type AccessEvent, assignSession, type RequestSession, type SessionState } from '../access/server/session.ts'

/** Кто пришёл с запросом. */
export type TestSession = { user: SessionUser; session?: Partial<RequestSession> } | 'guest' | 'banned' | 'unavailable'

function stateOf(session: TestSession): SessionState {
  if (session === 'unavailable') return { status: session, cause: new Error('сессию не прочитать: так задал тест') }
  if (typeof session === 'string') return { status: session }
  const { user, session: fields } = session
  return {
    status: 'user',
    user,
    session: { id: 'test-session-id', token: 'test-session', impersonatedBy: null, ...fields },
  }
}

/** Событие, на котором обёртка увидит такую сессию: `handler(withSession(event, { user }))`. Плагин сессии юниту не нужен. */
export function withSession<Event extends AccessEvent>(event: Event, session: TestSession): Event & H3Event {
  assignSession(event, stateOf(session))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ручка описана событием h3, а в юните его собирают руками */
  return event as Event & H3Event
}

export interface GuestAccessOptions {
  /** Адрес сервера тестов; сборка — та, что лежит в `.output`. */
  host: string
  /**
   * Что гостю отвечает не 401: статус и причина. Ключ — метод или `*` и маршрут из таблицы Nitro: `'GET /api/files/:id'`. `/**` в конце —
   * всё под префиксом, а если в этой папке есть ловушка `[...path].ts` — только она сама. Из нескольких подходящих записей берётся самая
   * точная.
   */
  open?: Readonly<Record<string, readonly [status: number, reason: string]>>
}

const ANY_METHOD = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const TIMEOUT_MS = 10_000
/* Ловушка: `[...].ts` Nitro пишет как `**`, `[...path].ts` — как `:path(.*)`, остальные формы приходят из настроек и модулей. */
const CATCH_ALL = /(?:\*{1,2}(?::\w+)?|:\w+(?:\(\.\*\)|[+*]))$/u
/* Глубже любой ручки рядом с ловушкой: на короткий адрес ответила бы `[id].ts`, и незакрытая ловушка сошла бы за закрытую. */
const CATCH_ALL_PATH = '1/1/1/1/1/1/1/1'
/* `:id`, `:id(\d+)`, `:id?`, `*`. */
const PATH_PARAMETER = /\*|:\w+(?:\([^)]*\))?\??/gu

interface OpenEntry {
  key: string
  method: string
  path: string
  /** Открывает всё под `path`, а не один маршрут. */
  isPrefix: boolean
  status: number
}

/* Запись ловушки ничего не меняет: `/api/files/:path(.*)` и `/api/files/**` — один маршрут. */
const canonical = (route: string): string => route.replace(CATCH_ALL, '**')

function apiRoutes(): { method: string; route: string }[] {
  const file = join(process.cwd(), '.output', SERVER_ROUTES_FILE)
  if (!existsSync(file)) throw new Error(`Нет ${file}: соберите проект, список маршрутов пишет \`stack.access\``)
  const routes: ServerRoute[] = JSON.parse(readFileSync(file, 'utf8'))
  const found = routes
    /* Со слешем на конце: `server/api/index.ts` — это маршрут `/api`. */
    .filter(({ route }) => `${route}/`.startsWith('/api/'))
    .flatMap(({ route, method }) =>
      (method === undefined ? ANY_METHOD : [method]).map((name) => ({ method: name, route })),
    )
  if (found.length === 0) throw new Error(`В ${file} нет ни одного маршрута под /api/`)
  return found
}

function parseEntry([key, [status]]: [string, readonly [number, string]], routes: ReadonlySet<string>): OpenEntry {
  const { method, path } = /^(?<method>\*|[A-Z]+) (?<path>\/\S+)$/u.exec(key)?.groups ?? {}
  if (method === undefined || path === undefined)
    throw new Error(`open: «${key}» — ожидалось «GET /api/…» или «* /api/…»`)
  /* Ловушка из таблицы — маршрут, а не префикс: иначе запись о ней молча открыла бы и соседей, о которых никто не написал. */
  return { key, method, path: canonical(path), isPrefix: path.endsWith('/**') && !routes.has(path), status }
}

function covers(entry: OpenEntry, method: string, route: string): boolean {
  if (entry.method !== '*' && entry.method !== method) return false
  return entry.isPrefix ? `${route}/`.startsWith(entry.path.slice(0, -2)) : entry.path === canonical(route)
}

/* Маршрут целиком точнее префикса, длинный префикс — короткого, метод — звёздочки. */
const precision = ({ isPrefix, path, method }: OpenEntry): number =>
  (isPrefix ? 0 : 1e6) + path.length * 2 + (method === '*' ? 0 : 1)

async function problemOf(host: string, method: string, route: string, expected?: number): Promise<string | undefined> {
  /* Значения непустые: с пустым запрос ушёл бы на соседний маршрут. */
  const url = host + route.replace(CATCH_ALL, CATCH_ALL_PATH).replaceAll(PATH_PARAMETER, '1')
  const response = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (response.headers.get('content-type')?.includes('text/html')) {
    return `ответила страница приложения (${response.status}), а не ручка`
  }
  if (expected !== undefined) {
    await response.body?.cancel()
    return response.status === expected ? undefined : `ждали ${expected}, пришло ${response.status}`
  }
  const body: unknown = await response.json().catch(() => undefined)
  return sessionProblem(response.status, body) === 'ended' ? undefined : `гость получил ${response.status}`
}

/**
 * Обходит гостем все маршруты сборки под `/api/**`, каждый — всеми его методами. Ответ обязан быть 401 `UNAUTHORIZED`; остальное
 * перечисляют в `open` с причиной. Лишняя запись, другой статус и страница приложения вместо ответа — ошибка.
 */
export async function guestAccess({ host, open = {} }: GuestAccessOptions): Promise<void> {
  const routes = apiRoutes()
  const known = new Set(routes.map(({ route }) => canonical(route)))
  const entries = Object.entries(open).map((entry) => parseEntry(entry, known))
  const used = new Set<OpenEntry>()
  const answers = await Promise.all(
    routes.map(async ({ method, route }) => {
      const [entry] = entries
        .filter((candidate) => covers(candidate, method, route))
        .toSorted((a, b) => precision(b) - precision(a))
      if (entry !== undefined) used.add(entry)
      const problem = await problemOf(host, method, route, entry?.status).catch(String)
      return problem === undefined ? [] : [`${method} ${route}: ${problem}`]
    }),
  )
  const unused = entries.filter((entry) => !used.has(entry)).map(({ key }) => `open: «${key}» — такого маршрута нет`)
  const problems = [...answers.flat(), ...unused]
  if (problems.length > 0)
    throw new Error(`Гостю открыто не то, что нужно:\n${problems.map((line) => `  ✖ ${line}`).join('\n')}`)
}
