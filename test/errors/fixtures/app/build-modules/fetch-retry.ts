/* The package's module calls `setupFetch` itself; here it is the only call. */
import type { Nuxt } from 'nuxt/schema'

import { setupFetch } from '../node_modules/@mttzzz/nuxt-stack/src/errors/setup.ts'

export default function fetchRetry(_options: unknown, nuxt: Nuxt) {
  setupFetch(nuxt)
}
