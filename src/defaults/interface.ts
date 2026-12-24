import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isFields } from '../errors/fields.ts'

const fieldsOf = (value: unknown, name: string): Record<string, unknown> => {
  const field: unknown = isFields(value) ? value[name] : undefined
  return isFields(field) ? field : {}
}

/* Подсказка Nuxt UI — одна строка без предела ширины: длинный текст растягивался на весь экран. `text-clip` снимает её `truncate`. */
const TOOLTIP = {
  content: 'h-auto min-h-6 max-w-64',
  text: 'text-clip whitespace-pre-line wrap-anywhere text-pretty',
}

/** Заводской вид Nuxt UI и поля с числом: колесо мыши их не меняет, точка годится вместо запятой. Что задал проект в своём `app.config.ts`, главнее. */
export function setupInterface(nuxt: Nuxt): void {
  addPlugin({ src: createResolver(import.meta.url).resolve('./runtime/number-field.client.ts'), mode: 'client' })

  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  const { appConfig } = nuxt.options
  const ui = fieldsOf(appConfig, 'ui')
  const tooltip = fieldsOf(ui, 'tooltip')
  Object.assign(appConfig, {
    ui: { ...ui, tooltip: { ...tooltip, slots: { ...TOOLTIP, ...fieldsOf(tooltip, 'slots') } } },
  })
  /* Классы Tailwind берёт из файлов проекта и тем Nuxt UI, а эти лежат в пакете. */
  nuxt.hook('app:templates', ({ templates }) => {
    const styles = templates.find(({ filename }) => filename === 'ui.css')
    const { getContents } = styles ?? {}
    if (styles === undefined || getContents === undefined) {
      throw new Error('[nuxt-stack] у Nuxt UI нет шаблона `ui.css`: классы подсказки некуда добавить')
    }
    styles.getContents = async (data) =>
      `${await getContents(data)}\n@source inline("${Object.values(TOOLTIP).join(' ')}");\n`
  })
}
