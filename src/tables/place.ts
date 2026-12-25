/* PLACE IN THE LIST: "Back" and "Forward" return to the same row, even one deeper than the first page.
   The tab remembers it until reload. */

import { computed, type ComputedRef, onBeforeUnmount, shallowRef, watch } from 'vue'

import type { List } from './list.ts'

interface Place {
  id: string | number
  /** Row number: if the row itself is gone, we land on the one now in its position. */
  index: number
  /** From the top of the table to the top of the row, px. */
  top: number
  /** The row was opened by click or keyboard: focus will return to it. */
  isFocused: boolean
}

const places = new Map<string, Place>()

const MARK = 'nuxt-stack:visit'
/** Mark of a browser history entry. Following a link always makes a new entry, and its list opens from the start. */
function visit(): number {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- router's data sits alongside; this name holds only the mark
  const state = history.state as Record<string, number> | null
  const known = state?.[MARK]
  if (known !== undefined) return known
  const mark = Date.now()
  history.replaceState({ ...state, [MARK]: mark }, '')
  return mark
}

/* While the user was on another page, new rows may have appeared above: we also search a bit past the old number. */
const BEYOND = 50
/* The table estimates the height of off-screen rows: we reach the place in several passes. */
const STEPS = 20

const rowsOf = (table: HTMLElement) => [...table.querySelectorAll<HTMLElement>('tr[data-index]')]
const indexOf = (row: HTMLElement) => Number(row.dataset.index)
const topOf = (row: HTMLElement, table: HTMLElement) =>
  row.getBoundingClientRect().top - table.getBoundingClientRect().top

/** `true`: the row is still being loaded, so the screen shows the start of the list, not the place being returned to. */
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
          /* With rows from the cache we only show the place: a fresh response may have shifted them. */
          if (isFresh) place.value = undefined
          return
        }
      }
      /* The scroll catches up on the first frame, the rows of the new place arrive on the second. */
      // oxlint-disable-next-line no-await-in-loop -- the next pass counts from the new place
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

  /* The user started acting on their own, anywhere: scrolling would be yanked out of their hands,
     and focus taken from someone already typing in the search. */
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

  onBeforeUnmount(() => {
    leave()
    const table = scroller()
    if (!table) return
    const header = table.querySelector('thead')?.offsetHeight ?? 0
    const seen = rowsOf(table).filter((row) => {
      const top = topOf(row, table)
      return top + row.offsetHeight > header && top < table.clientHeight
    })
    const focused = seen.find((row) => row.contains(document.activeElement))
    const row = focused ?? seen[0]
    const item = row && rows.value[indexOf(row)]
    if (!item) return
    places.set(name(), { id: item.id, index: indexOf(row), top: topOf(row, table), isFocused: focused !== undefined })
  })

  return computed(() => place.value !== undefined && !isFound.value && rows.value.length > 0)
}
