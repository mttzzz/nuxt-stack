import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { LIST_STATUS } from '../list-status.ts'
import { setupPackageClasses } from './package-classes.ts'
import { addTheme, type Theme } from './ui-theme.ts'

/* In Nuxt UI the select list is as wide as the field, and long names are truncated until they look
   identical. It grows to fit the longest one, but no wider than the screen; whatever does not fit wraps:
   similar records differ in their last words. */
const selectSlots = (component: 'select' | 'combobox') => ({
  content: `w-max min-w-(--reka-${component}-trigger-width) max-w-[min(calc(100vw-1rem),48rem)]`,
  itemLabel: 'text-clip whitespace-normal wrap-anywhere',
  itemDescription: 'text-clip whitespace-normal wrap-anywhere',
})
const comboboxTheme: Theme = {
  /* A list of headings is an empty list to Nuxt UI: it would write «Нет данных» above «Загрузка…». */
  slots: { ...selectSlots('combobox'), empty: `[&:has(~*_.${LIST_STATUS})]:hidden` },
  /* `virtualize` does not measure row heights, it assigns them: a wrapped second line would overlap the next row. */
  variants: {
    virtualize: { true: { itemLabel: 'truncate whitespace-nowrap', itemDescription: 'truncate whitespace-nowrap' } },
  },
}

/* The empty table's cell is as wide as the whole table, and on a phone words centered in it go off the screen edge. `left: 50%` on a sticky
   block is computed from the visible part, the translate brings its center back there, and the negative margin keeps it from hitting the
   cell edge. Percentages in the width do not stretch the table. A string without a block gets no shift: `transform` has no effect on it. */
const inView = ['sticky', 'left-1/2', 'ml-0', '-mr-[100%]', 'w-[min(100%,calc(100vw-2rem))]', '-translate-x-1/2']
  .map((name) => `[&>:not(span)]:${name}`)
  .join(' ')

const THEME: Theme = {
  /* The tooltip is a single line with no width limit: long text stretched across the whole screen. `text-clip` removes its `truncate`. */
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
  /* The hidden screen reader line "Step 2 of 5" is hardcoded in English in reka-ui; the screen reader reads the steps themselves anyway. */
  stepper: { slots: { root: '[&>[role=status]]:hidden' } },
  /* The area of the notices is 16 px taller than they are and would take the clicks there; the notices themselves have their own `pointer-events-auto`. */
  toaster: { slots: { viewport: 'pointer-events-none' } },
}

/**
 * The default look of Nuxt UI, and number fields: the mouse wheel does not change them, a point works in place of a comma. Whatever the
 * project set in its `app.config.ts` and styles takes precedence.
 */
export function setupInterface(nuxt: Nuxt): void {
  const runtime = createResolver(import.meta.url)
  addPlugin({ src: runtime.resolve('./runtime/number-field.client.ts'), mode: 'client' })
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  nuxt.options.css.unshift(runtime.resolve('./runtime/scrollbar.css'), runtime.resolve('./runtime/status-colors.css'))
  addTheme(THEME, nuxt)
  setupPackageClasses(nuxt)
}
