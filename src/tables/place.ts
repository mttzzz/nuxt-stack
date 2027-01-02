/* THE PLACE IN A LIST: «Back», «Forward» and a reload of the page return to the same row, even one deeper than the first page. */

import { computed, type ComputedRef, onBeforeUnmount, shallowRef, watch } from 'vue'

import { keepers } from '../keep/keepers.ts'
import type { List } from './list.ts'

interface Place {
  id: string | number
  /** The row's number: when the row itself is gone, we stand on the one now in its place. */
  index: number
  /** From the top of the table to the top of the row, px. */
  top: number
  /** The row was opened by a click or from the keyboard: focus returns to it. */
  isFocused: boolean
}

const places = new Map<string, Place>()

/** Under this name a history entry holds its mark; an entry the list itself pushes carries it on. */
export const VISIT_MARK = 'nuxt-stack:visit'
/** The mark of a browser history entry. A link always makes a new entry, and the list in it opens from the start. */
function visit(): number {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the router keeps its own beside it, and under this name there is only the mark
  const state = history.state as Record<string, number> | null
  const known = state?.[VISIT_MARK]
  if (known !== undefined) return known
  const mark = Date.now()
  history.replaceState({ ...state, [VISIT_MARK]: mark }, '')
  return mark
}

/* While the person was on another page, new rows may have come on top: we look a bit past the old number too. */
const BEYOND = 50
/* A reload asks for the rows portion by portion: a list read further than this opens at its start. */
const DEPTH = 1000
/* The table estimates the height of rows off screen: we reach the place in several steps. */
const STEPS = 20

const rowsOf = (table: HTMLElement) => [...table.querySelectorAll<HTMLElement>('tr[data-index]')]
const indexOf = (row: HTMLElement) => Number(row.dataset.index)
const topOf = (row: HTMLElement, table: HTMLElement) =>
  row.getBoundingClientRect().top - table.getBoundingClientRect().top

/** `true` while the row is still loading: the start of the list is on the screen, not the place being returned to. */
export function usePlace<Row extends { id: string | number }>(
  scroller: () => HTMLElement | undefined,
  { rows, status, hasMore, key, loadMore }: List<Row>,
): ComputedRef<boolean> {
  const mark = visit()
  const name = () => `${mark} ${key.value}`
  const place = shallowRef(places.get(name()))
  const isFound = shallowRef(false)

  let turn = 0
  async function bring(table: HTMLElement, index: number, { top, isFocused }: Place, isFresh: boolean): Promise<void> {
    turn += 1
    const mine = turn
    for (let step = 0; step < STEPS; step += 1) {
      if (mine !== turn) return
      let near: HTMLElement | undefined
      for (const row of rowsOf(table)) {
        if (!near || Math.abs(indexOf(row) - index) < Math.abs(indexOf(near) - index)) near = row
      }
      if (near) {
        const before = table.scrollTop
        table.scrollTop += topOf(near, table) - top + (index - indexOf(near)) * near.offsetHeight
        if (indexOf(near) === index && Math.abs(table.scrollTop - before) < 1) {
          if (isFocused) near.focus({ preventScroll: true })
          /* On cached rows the place is only shown: a fresh answer could have shifted them. */
          if (isFresh) place.value = undefined
          return
        }
      }
      /* The first frame lands the scroll, the second the rows of the new place. */
      // oxlint-disable-next-line no-await-in-loop -- the next step counts from the new place
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      })
    }
  }

  watch(
    [rows, status, scroller],
    ([shown, state, table]) => {
      const target = place.value
      if (!target || !table || shown.length === 0) return
      const isFresh = state === 'success' || state === 'error'
      let index = shown.findIndex((row) => row.id === target.id)
      if (index === -1) {
        if (!isFresh) return
        if (state === 'success' && hasMore.value && shown.length <= target.index + BEYOND) {
          void loadMore()
          return
        }
        index = Math.min(target.index, shown.length - 1)
      }
      isFound.value = true
      void bring(table, index, target, isFresh)
    },
    { flush: 'post' },
  )

  /* The person started acting, wherever it was: scrolling would tear out of their hands, and focus is with whoever is already typing in the search. */
  const listening = new AbortController()
  function leave(): void {
    listening.abort()
    turn += 1
    place.value = undefined
  }
  for (const event of ['wheel', 'pointerdown', 'keydown']) {
    addEventListener(event, leave, { capture: true, passive: true, signal: listening.signal })
  }
  watch(key, leave)

  function here(): Place | undefined {
    const table = scroller()
    if (!table) return undefined
    const header = table.querySelector('thead')?.offsetHeight ?? 0
    const seen = rowsOf(table).filter((row) => {
      const top = topOf(row, table)
      return top + row.offsetHeight > header && top < table.clientHeight
    })
    const focused = seen.find((row) => row.contains(document.activeElement))
    const row = focused ?? seen[0]
    const item = row && rows.value[indexOf(row)]
    return item && { id: item.id, index: indexOf(row), top: topOf(row, table), isFocused: focused !== undefined }
  }

  const keeper = {
    name: () => `place ${name()}`,
    save() {
      const last = place.value ?? ((scroller()?.scrollTop ?? 0) > 0 ? here() : undefined)
      return last && last.index < DEPTH ? { ...last, isFocused: false } : undefined
    },
    give(kept: unknown) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by `save`
      if (!listening.signal.aborted) place.value ??= kept as Place
    },
  }
  keepers.add(keeper)

  onBeforeUnmount(() => {
    keepers.delete(keeper)
    leave()
    const last = here()
    if (last) places.set(name(), last)
  })

  return computed(() => place.value !== undefined && !isFound.value && rows.value.length > 0)
}
