import { fileURLToPath } from 'node:url'

import type { Nitro, NitroEventHandler } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

/** Ручка пакета на неизвестный `/api/**`; по этому пути её узнают в таблице маршрутов. */
export const UNKNOWN_API_HANDLER = fileURLToPath(new URL('./runtime/server/unknown-api.ts', import.meta.url))

/* Ловушка всего `/api`: `[...].ts` Nitro называет `/api/**`, а `[...path].ts` — `/api/:path(.*)`. */
const CATCH_ALL = /^\/api\/(?:\*\*(?::\w+)?|:\w+\(\.\*\))$/u

/* Что общего у ручки из настроек, модуля и файла. */
interface Route {
  route?: string | undefined
  method?: string | undefined
  middleware?: boolean | undefined
}

/**
 * Ставит ручку перед каждым расчётом маршрутов Nitro, только если у проекта нет своей ловушки `/api` — файлом, настройкой или модулем.
 * Ловушка с методом (`[...path].get.ts`) не в счёт: остальные методы без пакетной отдали бы страницу.
 */
export function registerUnknownApi(nitro: Nitro): void {
  const own: NitroEventHandler = { route: '/api/**', handler: UNKNOWN_API_HANDLER }
  const { sync } = nitro.routing
  nitro.routing = Object.freeze({
    ...nitro.routing,
    sync() {
      const others = nitro.options.handlers.filter((handler) => handler !== own)
      /* `middleware` ручкам из настроек Nitro не ставит. */
      const configured = Object.entries(nitro.options.routes).map(([route, handler]): Route => ({
        route,
        method: typeof handler === 'string' ? undefined : handler.method,
      }))
      const routes: Route[] = [...others, ...configured, ...nitro.scannedHandlers]
      const taken = routes.some(
        ({ route = '', method, middleware }) => CATCH_ALL.test(route) && !method && middleware !== true,
      )
      nitro.options.handlers = taken ? others : [...others, own]
      sync()
    },
  })
}

/** Неизвестный `/api/**` — JSON 404 `ROUTE_NOT_FOUND` любым методом, а не страница приложения с кодом 200. */
export function setupUnknownApi(nuxt: Nuxt): void {
  nuxt.hook('nitro:init', registerUnknownApi)
}
