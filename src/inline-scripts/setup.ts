import { addRendererPlugin, addServerTemplate, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { minifyInline } from './minify.ts'

/* Scripts placed directly in the page markup. The server inserts them, not `app.head`: the latter goes whole into the browser build too.
   There the scripts would exist as a second copy, and the release number inside them would on every rollout change the name of the entry
   file and of everything that references it: a tab would re-download code in which nothing had changed. */

export interface InlineScript {
  /** Value of `data-nuxt-stack`: the script is recognized by it in the markup. */
  name: string
  code: string
  /** `head`: before anything the page loads: the listeners must be in place before the entry. */
  position: 'head' | 'bodyClose'
}

const added = new WeakMap<Nuxt, InlineScript[]>()

export function addInlineScript(script: InlineScript, nuxt: Nuxt): void {
  const scripts = added.get(nuxt)
  if (scripts !== undefined) {
    scripts.push(script)
    return
  }
  const own = [script]
  added.set(nuxt, own)
  /* `code` is read here, not when added: the text of some scripts is known only after all modules have run. */
  async function tagsAt(position: InlineScript['position']): Promise<string> {
    const tags = own
      .filter((item) => item.position === position)
      .map(async ({ name, code }) => `<script data-nuxt-stack="${name}">${await minifyInline(code)}</script>`)
    return JSON.stringify((await Promise.all(tags)).join(''))
  }
  addServerTemplate({
    filename: '#nuxt-stack/inline-scripts',
    getContents: async () =>
      `export const head = ${await tagsAt('head')}\nexport const bodyClose = ${await tagsAt('bodyClose')}\n`,
  })
  addRendererPlugin(createResolver(import.meta.url).resolve('./runtime/render.ts'))
}
