import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { LIST_STATUS } from '../list-status.ts'
import { setupPackageClasses } from './package-classes.ts'
import { addTheme, type Theme } from './ui-theme.ts'

/* Список выбора у Nuxt UI — шириной с поле, и длинные названия обрезаны до одинаковых. Растёт по самому длинному, но не шире экрана; что не
   поместилось, переносится: похожие записи различаются последними словами. */
const selectSlots = (component: 'select' | 'combobox') => ({
  content: `w-max min-w-(--reka-${component}-trigger-width) max-w-[min(calc(100vw-1rem),48rem)]`,
  itemLabel: 'text-clip whitespace-normal wrap-anywhere',
  itemDescription: 'text-clip whitespace-normal wrap-anywhere',
})
const comboboxTheme: Theme = {
  /* A list of headings is an empty list to Nuxt UI: it would write «Нет данных» above «Загрузка…». */
  slots: { ...selectSlots('combobox'), empty: `[&:has(~*_.${LIST_STATUS})]:hidden` },
  /* Высоту строк `virtualize` не меряет, а назначает: перенесённая вторая строка легла бы на следующую. */
  variants: {
    virtualize: { true: { itemLabel: 'truncate whitespace-nowrap', itemDescription: 'truncate whitespace-nowrap' } },
  },
}

/* Ячейка пустой таблицы — шириной со всю таблицу, и на телефоне слова по её центру уезжают за край экрана. `left: 50%` у прилипающего блока
   считается от видимой части, сдвиг возвращает его центр туда же, а отрицательный отступ не даёт упереться в край ячейки. Проценты в ширине
   таблицу не растягивают. Строке без блока сдвиг не положен: `transform` на неё не действует. */
const inView = ['sticky', 'left-1/2', 'ml-0', '-mr-[100%]', 'w-[min(100%,calc(100vw-2rem))]', '-translate-x-1/2']
  .map((name) => `[&>:not(span)]:${name}`)
  .join(' ')

const THEME: Theme = {
  /* Подсказка — одна строка без предела ширины: длинный текст растягивался на весь экран. `text-clip` снимает её `truncate`. */
  tooltip: {
    slots: {
      content: 'h-auto min-h-6 max-w-64',
      text: 'text-clip whitespace-pre-line wrap-anywhere text-pretty',
    },
  },
  select: { slots: selectSlots('select') },
  selectMenu: comboboxTheme,
  inputMenu: comboboxTheme,
  table: { slots: { empty: inView, loading: inView } },
  /* Скрытая строка для диктора «Step 2 of 5» зашита в reka-ui по-английски; сами шаги он читает и так. */
  stepper: { slots: { root: '[&>[role=status]]:hidden' } },
  /* The area of the notices is 16 px taller than they are and would take the clicks there; the notices themselves have their own `pointer-events-auto`. */
  toaster: { slots: { viewport: 'pointer-events-none' } },
}

/**
 * Заводской вид Nuxt UI и поля с числом: колесо мыши их не меняет, точка годится вместо запятой. Что задал проект в своём `app.config.ts` и
 * стилях, главнее.
 */
export function setupInterface(nuxt: Nuxt): void {
  const runtime = createResolver(import.meta.url)
  addPlugin({ src: runtime.resolve('./runtime/number-field.client.ts'), mode: 'client' })
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  nuxt.options.css.unshift(runtime.resolve('./runtime/scrollbar.css'), runtime.resolve('./runtime/status-colors.css'))
  addTheme(THEME, nuxt)
  setupPackageClasses(nuxt)
}
