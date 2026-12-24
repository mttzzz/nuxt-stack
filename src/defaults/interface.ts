import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { addTheme } from './ui-theme.ts'

/* Подсказка Nuxt UI — одна строка без предела ширины: длинный текст растягивался на весь экран. `text-clip` снимает её `truncate`. */
const TOOLTIP = {
  tooltip: {
    slots: {
      content: 'h-auto min-h-6 max-w-64',
      text: 'text-clip whitespace-pre-line wrap-anywhere text-pretty',
    },
  },
}

/** Заводской вид Nuxt UI и поля с числом: колесо мыши их не меняет, точка годится вместо запятой. Что задал проект в своём `app.config.ts`, главнее. */
export function setupInterface(nuxt: Nuxt): void {
  addPlugin({ src: createResolver(import.meta.url).resolve('./runtime/number-field.client.ts'), mode: 'client' })
  if (hasNuxtModule('@nuxt/ui', nuxt)) addTheme(TOOLTIP, nuxt)
}
