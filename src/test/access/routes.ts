import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { SERVER_ROUTES_FILE, type ServerRoute } from '../../access/server-routes.ts'

/* The build's endpoints under `/api/**` and the entries for them in the test settings: `'GET /api/users/:id'`, `'* /api/internal/**'`. */

/* Nitro writes the `[...].ts` catch-all as `**` and `[...path].ts` as `:path(.*)`; the other forms come from settings and modules. */
export const CATCH_ALL = /(?:\*{1,2}(?::\w+)?|:\w+(?:\(\.\*\)|[+*]))$/u
/* `:id`, `:id(\d+)`, `:id?`, `*`. */
export const PATH_PARAMETER = /\*|:(?<name>\w+)(?:\([^)]*\))?\??/gu

export interface ApiRoute {
  /** `*`: the endpoint responds to any method. */
  method: string
  route: string
}

export const keyOf = ({ method, route }: ApiRoute): string => `${method} ${route}`

export interface RouteEntry {
  key: string
  method: string
  path: string
  /** Refers to everything under `path`, not to a single route. */
  isPrefix: boolean
}

/* How a catch-all is written changes nothing: `/api/files/:path(.*)` and `/api/files/**` are one route. */
const canonical = (route: string): string => route.replace(CATCH_ALL, '**')

export function apiRoutes(): ApiRoute[] {
  const file = join(process.cwd(), '.output', SERVER_ROUTES_FILE)
  if (!existsSync(file)) throw new Error(`Нет ${file}: соберите проект, список маршрутов пишет \`stack.access\``)
  const routes: ServerRoute[] = JSON.parse(readFileSync(file, 'utf8'))
  const found = routes
    /* With a trailing slash: `server/api/index.ts` is the `/api` route. */
    .filter(({ route }) => `${route}/`.startsWith('/api/'))
    .map(({ route, method = '*' }) => ({ method, route }))
  if (found.length === 0) throw new Error(`В ${file} нет ни одного маршрута под /api/`)
  return found
}

/** Parses the keys of the `option` setting. */
export function routeEntries(option: string, keys: readonly string[], routes: readonly ApiRoute[]): RouteEntry[] {
  const known = new Set(routes.map(({ route }) => canonical(route)))
  return keys.map((key) => {
    const { method, path } = /^(?<method>\*|[A-Z]+) (?<path>\/\S+)$/u.exec(key)?.groups ?? {}
    if (method === undefined || path === undefined)
      throw new Error(`${option}: «${key}» — ожидалось «GET /api/…» или «* /api/…»`)
    /* A catch-all from the table is a route, not a prefix: otherwise its entry would silently also apply
       to neighbors nobody wrote about. */
    return { key, method, path: canonical(path), isPrefix: path.endsWith('/**') && !known.has(path) }
  })
}

export function covers(entry: RouteEntry, { method, route }: ApiRoute): boolean {
  if (entry.method !== '*' && entry.method !== method) return false
  return entry.isPrefix ? `${route}/`.startsWith(entry.path.slice(0, -2)) : entry.path === canonical(route)
}

/* A whole route is more precise than a prefix, a long prefix than a short one, a method than an asterisk. */
const precision = ({ isPrefix, path, method }: RouteEntry): number =>
  (isPrefix ? 0 : 1e6) + path.length * 2 + (method === '*' ? 0 : 1)

/** The most precise of the entries about this route. */
export function closest<Entry extends RouteEntry>(entries: readonly Entry[], route: ApiRoute): Entry | undefined {
  return entries.filter((entry) => covers(entry, route)).toSorted((a, b) => precision(b) - precision(a))[0]
}
