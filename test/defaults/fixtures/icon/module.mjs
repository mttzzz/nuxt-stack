/* Вместо настоящего `@nuxt/icon`: записывает опции, с которыми его поставил Nuxt. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { defineNuxtModule } from '@nuxt/kit'

export default defineNuxtModule({
  meta: { name: '@nuxt/icon', configKey: 'icon' },
  defaults: { clientBundle: { icons: [] } },
  setup: (options, nuxt) => writeFile(join(nuxt.options.rootDir, 'icon-options.json'), JSON.stringify(options)),
})
