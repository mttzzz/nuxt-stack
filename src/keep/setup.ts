import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { skipPrefetch } from '../defaults/prefetch.ts'

const FORM = '/@nuxt/ui/dist/runtime/components/Form.vue'

/** A reload of the page brings back what was typed in a form, the window over a record and the place in what scrolls. */
export function setupKeep(nuxt: Nuxt): void {
  const runtime = createResolver(import.meta.url)
  addPlugin({ src: runtime.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  skipPrefetch('keep/boxes.ts', nuxt)
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  addPlugin({ src: runtime.resolve('./runtime/draw.client.ts'), mode: 'client' })
  skipPrefetch('keep/runtime/draw-note.ts', nuxt)
  const form = runtime.resolve('./form.ts')
  nuxt.hook('components:extend', (components) => {
    for (const component of components) {
      if (!component.filePath.endsWith(FORM)) continue
      /* The types stay those of Nuxt UI. */
      component.declarationPath ??= component.filePath
      component.filePath = form
    }
  })
}
