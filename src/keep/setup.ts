import { addPlugin, addTemplate, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { skipPrefetch } from '../defaults/prefetch.ts'
import type { KeepParts } from './keepers.ts'

const FORM = '/@nuxt/ui/dist/runtime/components/Form.vue'

/**
 * A reload of the page brings back what was typed in a form, the window over a record and the place in what scrolls. Switched off, the code of
 * the forms is there all the same and keeps nothing.
 */
export function setupKeep(nuxt: Nuxt, parts: KeepParts | false = {}): void {
  const runtime = createResolver(import.meta.url)
  const hasUi = hasNuxtModule('@nuxt/ui', nuxt)
  nuxt.options.alias['#nuxt-stack/keep/draw'] = runtime.resolve(
    hasUi ? './runtime/draw-note.ts' : './runtime/draw-none.ts',
  )
  if (parts === false) return
  const { dst } = addTemplate({
    filename: 'nuxt-stack/keep-config.mjs',
    write: true,
    getContents: () => `export const parts = ${JSON.stringify(parts)}\n`,
  })
  nuxt.options.alias['#nuxt-stack/keep/config'] = dst
  addPlugin({ src: runtime.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  skipPrefetch('keep/boxes.ts', nuxt)
  skipPrefetch('keep/runtime/draw-note.ts', nuxt)
  if (!hasUi) return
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
