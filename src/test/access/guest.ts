import { sessionProblem } from '../../access/index.ts'
import { apiRoutes, CATCH_ALL, closest, PATH_PARAMETER, routeEntries } from './routes.ts'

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

const TIMEOUT_MS = 10_000
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
/* Глубже любой ручки рядом с ловушкой: на короткий адрес ответила бы `[id].ts`, и незакрытая ловушка сошла бы за закрытую. */
const CATCH_ALL_PATH = '1/1/1/1/1/1/1/1'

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
