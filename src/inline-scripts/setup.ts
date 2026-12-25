import { addRendererPlugin, addServerTemplate, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { minifyInline } from './minify.ts'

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
  /* `code` читается здесь, а не при добавлении: чей-то текст известен, только когда отработали все модули. */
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
