import { fileURLToPath } from 'node:url'

import type { Nitro, NitroEventHandler } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

/** Ручка пакета на неизвестный `/api/**`; по этому пути её узнают в таблице маршрутов. */
export const UNKNOWN_API_HANDLER = fileURLToPath(new URL('./runtime/server/unknown-api.ts', import.meta.url))

/**
 * Ставит ручку перед каждым расчётом маршрутов Nitro. При одинаковом маршруте побеждает стоящий раньше: ловушки проекта из настроек и
 * модулей идут раньше пакетной сами, а файлы из `server/` Nitro берёт после настроек — поэтому рядом со своей `server/api/[...].ts`
 * пакетной нет.
 */
export function registerUnknownApi(nitro: Nitro): void {
  const own: NitroEventHandler = { route: '/api/**', handler: UNKNOWN_API_HANDLER }
  const { sync } = nitro.routing
  nitro.routing = Object.freeze({
    ...nitro.routing,
    sync() {
      const others = nitro.options.handlers.filter((handler) => handler !== own)
      /* Ловушка с методом (`[...path].get.ts`) не в счёт: остальные методы без пакетной отдали бы страницу. */
      const scanned = nitro.scannedHandlers.some(
        ({ route, method, middleware }) => route === '/api/**' && !method && middleware !== true,
      )
      nitro.options.handlers = scanned ? others : [...others, own]
      sync()
    },
  })
}

/** Неизвестный `/api/**` — JSON 404 `ROUTE_NOT_FOUND` любым методом, а не страница приложения с кодом 200. */
export function setupUnknownApi(nuxt: Nuxt): void {
  nuxt.hook('nitro:init', registerUnknownApi)
}
