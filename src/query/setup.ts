import { createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isInstalled } from '../installed.ts'

const NAVBAR = '/@nuxt/ui/dist/runtime/components/DashboardNavbar.vue'

/** Полоска о сбое чтения — под каждой `UDashboardNavbar`: у новой страницы её не забыть. Свою шапку с этим именем не трогаем. */
export function setupReadNotice(nuxt: Nuxt): void {
  if (!hasNuxtModule('@nuxt/ui', nuxt) || !isInstalled('@tanstack/vue-query')) return
  const navbar = createResolver(import.meta.url).resolve('./navbar.ts')
  nuxt.hook('components:extend', (components) => {
    for (const component of components) {
      if (component.filePath.endsWith(NAVBAR)) component.filePath = navbar
    }
  })
}
