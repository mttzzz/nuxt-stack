import { addPlugin, addTemplate, createResolver, hasNuxtModule, useLogger } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { skipPrefetch } from '../defaults/prefetch.ts'
import type { KeepParts } from './types.ts'

const FORM = '/@nuxt/ui/dist/runtime/components/Form.vue'

/**
 * A reload of the page brings back what was typed in a form, the window over a record and the place in what scrolls. Switched off, the code of
 * the forms is there all the same and keeps nothing. `isHeard`: the writes of the page are heard (`stack.version`).
 */
export function setupKeep(nuxt: Nuxt, parts: KeepParts | false = {}, isHeard = true): void {
  const runtime = createResolver(import.meta.url)
  const hasUi = hasNuxtModule('@nuxt/ui', nuxt)
  nuxt.options.alias['#nuxt-stack/keep/draw'] = runtime.resolve(
    hasUi ? './runtime/draw-note.ts' : './runtime/draw-none.ts',
  )
  if (parts === false) return
  const { dst } = addTemplate({
    filename: 'nuxt-stack/keep-config.mjs',
    write: true,
    getContents: () => `export const parts = ${JSON.stringify(parts)}\nexport const isDeaf = ${String(!isHeard)}\n`,
  })
  nuxt.options.alias['#nuxt-stack/keep/config'] = dst
  addPlugin({ src: runtime.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  for (const file of ['late/index.ts', 'note-words.vue', 'runtime/draw-note.ts']) skipPrefetch(`keep/${file}`, nuxt)
  if (!isHeard && nuxt.options.dev) {
    useLogger('nuxt-stack').warn(
      'stack.version: false — записи никто не слышит, и отправленную форму не отличить от незаконченной: введённое в новые формы после перезагрузки не предлагается',
    )
  }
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
