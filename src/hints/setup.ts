import { addPlugin, addVitePlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { skipPrefetch } from '../defaults/prefetch.ts'

/** Whether a portal that says nothing of `stack.hints` has them. */
export const HINTS_BY_DEFAULT = true

/** A bare icon says what it does, under the mouse and under the focus of the keyboard. */
export function setupHints(nuxt: Nuxt): void {
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  addPlugin({ src: createResolver(import.meta.url).resolve('./runtime/hints.client.ts'), mode: 'client' })
  skipPrefetch('hints/runtime/start.ts', nuxt)
  /* The very copy of Reka that `UApp` has: it is a dependency of Nuxt UI, and the package cannot see it. */
  addVitePlugin({
    name: 'nuxt-stack:hints-reka',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (id !== '#nuxt-stack/hints/reka') return undefined
      const tooltip = await this.resolve('@nuxt/ui/components/Tooltip.vue', importer)
      return tooltip && this.resolve('reka-ui', tooltip.id)
    },
  })
}
