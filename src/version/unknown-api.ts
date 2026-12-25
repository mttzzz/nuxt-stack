import { fileURLToPath } from 'node:url'

import type { Nitro, NitroEventHandler } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

/** The package's handler for unknown `/api/**`; it is recognized in the route table by this path. */
export const UNKNOWN_API_HANDLER = fileURLToPath(new URL('./runtime/server/unknown-api.ts', import.meta.url))

/* Catch-all for the whole `/api`: Nitro names `[...].ts` `/api/**`, and `[...path].ts` `/api/:path(.*)`. */
const CATCH_ALL = /^\/api\/(?:\*\*(?::\w+)?|:\w+\(\.\*\))$/u

/* What handlers from config, from a module and from a file have in common. */
interface Route {
  route?: string | undefined
  method?: string | undefined
  middleware?: boolean | undefined
}

/**
 * Adds the handler before every Nitro route calculation, only if the project has no `/api` catch-all of its own: by file, config or module.
 * A catch-all with a method (`[...path].get.ts`) does not count: without the package one, other methods would return the page.
 */
export function registerUnknownApi(nitro: Nitro): void {
  const own: NitroEventHandler = { route: '/api/**', handler: UNKNOWN_API_HANDLER }
  const { sync } = nitro.routing
  nitro.routing = Object.freeze({
    ...nitro.routing,
    sync() {
      const others = nitro.options.handlers.filter((handler) => handler !== own)
      /* Nitro does not set `middleware` on handlers from config. */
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

/** An unknown `/api/**` is a JSON 404 `ROUTE_NOT_FOUND` for any method, not the application page with status 200. */
export function setupUnknownApi(nuxt: Nuxt): void {
  nuxt.hook('nitro:init', registerUnknownApi)
}
