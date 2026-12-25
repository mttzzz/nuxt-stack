import { sessionProblem } from '../../access/index.ts'
import { apiRoutes, CATCH_ALL, closest, PATH_PARAMETER, routeEntries } from './routes.ts'

export interface GuestAccessOptions {
  /** Address of the test server; the build is the one in `.output`. */
  host: string
  /**
   * What answers a guest with something other than 401: status and reason. The key is a method or `*` and a route
   * from the Nitro table: `'GET /api/files/:id'`. `/**` at the end means everything under the prefix, but if that
   * folder has a catch-all `[...path].ts`, only the catch-all itself. Of several matching entries the most
   * specific one is used.
   */
  open?: Readonly<Record<string, readonly [status: number, reason: string]>>
}

const TIMEOUT_MS = 10_000
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
/* Deeper than any endpoint next to a catch-all: `[id].ts` would answer a short address,
   and an unprotected catch-all would pass for a protected one. */
const CATCH_ALL_PATH = '1/1/1/1/1/1/1/1'

async function problemOf(host: string, method: string, route: string, expected?: number): Promise<string | undefined> {
  /* The values are non-empty: with an empty one the request would go to a neighboring route. */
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
 * Walks as a guest through all build routes under `/api/**`, each with all its methods. The response must be
 * 401 `UNAUTHORIZED`; everything else is listed in `open` with a reason. An extra entry, a different status and
 * an application page instead of a response are errors.
 */
export async function guestAccess({ host, open = {} }: GuestAccessOptions): Promise<void> {
  const routes = apiRoutes().flatMap(({ method, route }) =>
    (method === '*' ? METHODS : [method]).map((name) => ({ method: name, route })),
  )
  const entries = routeEntries('open', Object.keys(open), routes)
  const used = new Set<string>()
  const answers = await Promise.all(
    routes.map(async ({ method, route }) => {
      const key = closest(entries, { method, route })?.key
      if (key !== undefined) used.add(key)
      const problem = await problemOf(host, method, route, key === undefined ? undefined : open[key]?.[0]).catch(String)
      return problem === undefined ? [] : [`${method} ${route}: ${problem}`]
    }),
  )
  const unused = entries.filter(({ key }) => !used.has(key)).map(({ key }) => `open: «${key}» — такого маршрута нет`)
  const problems = [...answers.flat(), ...unused]
  if (problems.length > 0)
    throw new Error(`Гостю открыто не то, что нужно:\n${problems.map((line) => `  ✖ ${line}`).join('\n')}`)
}
