import { createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isInstalled } from '../installed.ts'

const NAVBAR = '/@nuxt/ui/dist/runtime/components/DashboardNavbar.vue'

/** The read failure strip goes under every `UDashboardNavbar`, so a new page can't miss it. A custom header of that name is left alone. */
export function setupReadNotice(nuxt: Nuxt): void {
  if (!hasNuxtModule('@nuxt/ui', nuxt) || !isInstalled('@tanstack/vue-query')) return
  const navbar = createResolver(import.meta.url).resolve('./navbar.ts')
  nuxt.hook('components:extend', (components) => {
    for (const component of components) {
      if (component.filePath.endsWith(NAVBAR)) component.filePath = navbar
    }
  })
}
