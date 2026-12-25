/* `$fetch` without retries. ofetch retries a GET by itself on a dropped connection and on 408, 409, 425, 429,
   500, 502–504, with no delay: on top of vue-query retries this means duplicate requests and a second attempt
   on 500. Nuxt creates its own `$fetch` in a build template, so the template is what gets patched: replacing
   `globalThis.$fetch` from a plugin would be too late. `import { $fetch } from 'ofetch'` stays as is. */

import type { Nuxt } from 'nuxt/schema'

/* The render server and the browser. */
const TEMPLATES = ['fetch.server.mjs', 'fetch.client.mjs']

/* What gets patched is not how `$fetch` is created but what comes out of the template: on the server a Nitro
   plugin sets it before the template does. A call's own `retry` overrides the default, and the project's
   `$fetch.create` inherits it. */
const EXPORT = /^export const \$fetch = (?<created>.+)$/mu

export function setupFetch(nuxt: Nuxt): void {
  /* Here and not in `getContents`: Nuxt only logs a template error and goes on building. */
  nuxt.hook('app:templates', async (app) => {
    for (const filename of TEMPLATES) {
      const index = app.templates.findIndex((template) => template.filename === filename)
      const template = app.templates[index]
      // oxlint-disable-next-line no-await-in-loop -- there are two templates, and the build fails on the first
      const source = await template?.getContents?.({ nuxt, app, options: template.options ?? {} })
      if (!template || !source || !EXPORT.test(source)) {
        throw new Error(
          `[nuxt-stack] не нашли, где Nuxt создаёт $fetch (шаблон ${filename}): в этой версии Nuxt он устроен иначе. ` +
            'Обновите @mttzzz/nuxt-stack',
        )
      }
      const patched = source.replace(
        EXPORT,
        (_line, created: string) =>
          `export const $fetch = /*#__PURE__*/ (() => (globalThis.$fetch = (${created}).create({ retry: 0 })))()`,
      )
      app.templates[index] = { ...template, getContents: () => patched }
    }
  })
}
