/* WHAT ONLY THE BUILD OF A STAND HAS. The stand gives its build a key of its own (`build.ts`); a production build does not have it, and none
   of this is in its bundle. */

import { fileURLToPath } from 'node:url'

import type { Nuxt } from 'nuxt/schema'

import { BUILD_KEY } from './processes.ts'

export const isStandBuild = (): boolean => process.env[BUILD_KEY] !== undefined

/** In place of the sockets of the server: see the file. */
export const RELAY = fileURLToPath(new URL('./runtime/relay.ts', import.meta.url))

/** The server remembers what each of its routes asks of the database (the page inspection compares it with `meta.live`), and leads the tab to
 *  Centrifugo where the socket does not get through. */
export function setupStand(nuxt: Nuxt): void {
  const middleware = (route: string, file: string) => ({
    route,
    middleware: true,
    handler: fileURLToPath(new URL(`./runtime/${file}`, import.meta.url)),
  })
  nuxt.hook('nitro:init', ({ options }) => {
    options.handlers.unshift(middleware('/connection/**', 'ways.ts'), middleware('/**', 'reads.ts'))
  })
}
