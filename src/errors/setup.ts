/* `$fetch` без повторов. ofetch сам повторяет GET при обрыве и 408, 409, 425, 429, 500, 502–504, без паузы: поверх повторов
   vue-query это двойные запросы и второй заход на 500. Nuxt создаёт свой `$fetch` в шаблоне сборки, поэтому правится он: подмена
   `globalThis.$fetch` из плагина опоздала бы. `import { $fetch } from 'ofetch'` остаётся как есть. */

import type { Nuxt } from 'nuxt/schema'

/* Сервер рендера и браузер. */
const TEMPLATES = ['fetch.server.mjs', 'fetch.client.mjs']

/* Правится не то, как `$fetch` создан, а что из шаблона выходит: на сервере его раньше шаблона ставит плагин Nitro. Свой `retry`
   вызова главнее умолчания, а `$fetch.create` проекта его наследует. */
const EXPORT = /^export const \$fetch = (?<created>.+)$/mu

export function setupFetch(nuxt: Nuxt): void {
  /* Здесь, а не в `getContents`: ошибку шаблона Nuxt только пишет в журнал и собирает дальше. */
  nuxt.hook('app:templates', async (app) => {
    for (const filename of TEMPLATES) {
      const index = app.templates.findIndex((template) => template.filename === filename)
      const template = app.templates[index]
      // oxlint-disable-next-line no-await-in-loop -- шаблонов два, и сборка падает на первом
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
