import { addRendererPlugin, addServerTemplate, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

/* Скрипты прямо в разметке страницы. Вставляет их сервер, а не `app.head`: тот целиком едет и в браузерную сборку. Там скрипты лежали бы
   вторым экземпляром, а номер выпуска внутри них менял бы на каждой выкатке имя входного файла и всех, кто на него ссылается: вкладка
   качала бы заново код, в котором ничего не изменилось. */

export interface InlineScript {
  /** Значение `data-nuxt-stack`: по нему скрипт узнают в разметке. */
  name: string
  code: string
  /** `head` — раньше всего, что страница грузит: слушатели обязаны стоять до entry. */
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
  const tagsAt = (position: InlineScript['position']): string =>
    own
      .filter((item) => item.position === position)
      .map(({ name, code }) => `<script data-nuxt-stack="${name}">${code}</script>`)
      .join('')
  addServerTemplate({
    filename: '#nuxt-stack/inline-scripts',
    getContents: () =>
      `export const head = ${JSON.stringify(tagsAt('head'))}\nexport const bodyClose = ${JSON.stringify(tagsAt('bodyClose'))}\n`,
  })
  addRendererPlugin(createResolver(import.meta.url).resolve('./runtime/render.ts'))
}
