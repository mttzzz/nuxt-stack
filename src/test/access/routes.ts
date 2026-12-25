import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { SERVER_ROUTES_FILE, type ServerRoute } from '../../access/server-routes.ts'

/* Ручки сборки под `/api/**` и записи о них в настройках тестов: `'GET /api/users/:id'`, `'* /api/internal/**'`. */

/* Ловушка: `[...].ts` Nitro пишет как `**`, `[...path].ts` — как `:path(.*)`, остальные формы приходят из настроек и модулей. */
export const CATCH_ALL = /(?:\*{1,2}(?::\w+)?|:\w+(?:\(\.\*\)|[+*]))$/u
/* `:id`, `:id(\d+)`, `:id?`, `*`. */
export const PATH_PARAMETER = /\*|:(?<name>\w+)(?:\([^)]*\))?\??/gu

export interface ApiRoute {
  /** `*` — ручка отвечает на любой. */
  method: string
  route: string
}

export const keyOf = ({ method, route }: ApiRoute): string => `${method} ${route}`

export interface RouteEntry {
  key: string
  method: string
  path: string
  /** Говорит обо всём под `path`, а не об одном маршруте. */
  isPrefix: boolean
}

/* Запись ловушки ничего не меняет: `/api/files/:path(.*)` и `/api/files/**` — один маршрут. */
const canonical = (route: string): string => route.replace(CATCH_ALL, '**')

export function apiRoutes(): ApiRoute[] {
  const file = join(process.cwd(), '.output', SERVER_ROUTES_FILE)
  if (!existsSync(file)) throw new Error(`Нет ${file}: соберите проект, список маршрутов пишет \`stack.access\``)
  const routes: ServerRoute[] = JSON.parse(readFileSync(file, 'utf8'))
  const found = routes
    /* Со слешем на конце: `server/api/index.ts` — это маршрут `/api`. */
    .filter(({ route }) => `${route}/`.startsWith('/api/'))
    .map(({ route, method = '*' }) => ({ method, route }))
  if (found.length === 0) throw new Error(`В ${file} нет ни одного маршрута под /api/`)
  return found
}

/** Разбирает ключи настройки `option`. */
export function routeEntries(option: string, keys: readonly string[], routes: readonly ApiRoute[]): RouteEntry[] {
  const known = new Set(routes.map(({ route }) => canonical(route)))
  return keys.map((key) => {
    const { method, path } = /^(?<method>\*|[A-Z]+) (?<path>\/\S+)$/u.exec(key)?.groups ?? {}
    if (method === undefined || path === undefined)
      throw new Error(`${option}: «${key}» — ожидалось «GET /api/…» или «* /api/…»`)
    /* Ловушка из таблицы — маршрут, а не префикс: иначе запись о ней молча говорила бы и о соседях, о которых никто не написал. */
    return { key, method, path: canonical(path), isPrefix: path.endsWith('/**') && !known.has(path) }
  })
}

export function covers(entry: RouteEntry, { method, route }: ApiRoute): boolean {
  if (entry.method !== '*' && entry.method !== method) return false
  return entry.isPrefix ? `${route}/`.startsWith(entry.path.slice(0, -2)) : entry.path === canonical(route)
}

/* Маршрут целиком точнее префикса, длинный префикс — короткого, метод — звёздочки. */
const precision = ({ isPrefix, path, method }: RouteEntry): number =>
  (isPrefix ? 0 : 1e6) + path.length * 2 + (method === '*' ? 0 : 1)

/** Самая точная из записей об этом маршруте. */
export function closest<Entry extends RouteEntry>(entries: readonly Entry[], route: ApiRoute): Entry | undefined {
  return entries.filter((entry) => covers(entry, route)).toSorted((a, b) => precision(b) - precision(a))[0]
}
