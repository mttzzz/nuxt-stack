import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { skipPrefetch } from '../defaults/prefetch.ts'

/** Whether a portal that says nothing of `stack.hints` has them. */
export const HINTS_BY_DEFAULT = true

/** A bare icon says what it does, under the mouse and under the focus of the keyboard. */
export function setupHints(nuxt: Nuxt): void {
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  addPlugin({ src: createResolver(import.meta.url).resolve('./runtime/hints.client.ts'), mode: 'client' })
  skipPrefetch('hints/runtime/start.ts', nuxt)
}
