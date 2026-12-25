/* Imitates a Nuxt where the browser `$fetch` is no longer created this way (`changed`) or the server template is absent (`missing`). */
import type { Nuxt } from 'nuxt/schema'

export default function breakFetch(_options: unknown, nuxt: Nuxt) {
  const mode = process.env.FIXTURE_BREAK_FETCH
  if (mode === 'missing') {
    nuxt.hook('app:templates', (app) => {
      app.templates = app.templates.filter((template) => template.filename !== 'fetch.server.mjs')
    })
  }
  if (mode === 'changed') {
    nuxt.hook('app:templates', (app) => {
      app.templates = app.templates.map((template) =>
        template.filename === 'fetch.client.mjs'
          ? { ...template, getContents: () => "export { ofetch as $fetch } from 'ofetch'\n" }
          : template,
      )
    })
  }
}
