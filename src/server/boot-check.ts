import { fileURLToPath } from 'node:url'

import type { Nuxt } from 'nuxt/schema'

import { addEarlyEntry } from '../sentry/build/server-build.ts'

/** The built server does not start without these environment variables. */
export function setupBootCheck(requiredEnv: readonly string[], nuxt: Nuxt): void {
  if (nuxt.options.dev) return
  nuxt.hook('nitro:init', ({ options }) => {
    options.virtual['#nuxt-stack/boot-check'] = `export const requiredEnv = ${JSON.stringify(requiredEnv)}`
  })
  addEarlyEntry(nuxt, 'boot-check.server', fileURLToPath(new URL('./runtime/boot-check.ts', import.meta.url)))
}
