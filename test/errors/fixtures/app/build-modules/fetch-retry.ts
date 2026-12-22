/* Модуль пакета зовёт `setupFetch` у себя; здесь — он один. */
import type { Nuxt } from 'nuxt/schema'

import { setupFetch } from '../node_modules/@mttzzz/nuxt-stack/src/errors/setup.ts'

export default function fetchRetry(_options: unknown, nuxt: Nuxt) {
  setupFetch(nuxt)
}
