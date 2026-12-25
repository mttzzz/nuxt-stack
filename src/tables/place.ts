/* МЕСТО В СПИСКЕ: «Назад» и «Вперёд» возвращают к той же строке, даже если она глубже первой страницы. Помнит вкладка, до перезагрузки. */

import { computed, type ComputedRef, onBeforeUnmount, shallowRef, watch } from 'vue'

import type { List } from './list.ts'

interface Place {
  id: string | number
  /** Номер строки: если её самой уже нет, встаём на ту, что теперь на её месте. */
  index: number
  /** От верха таблицы до верха строки, px. */
  top: number
  /** Строку открыли щелчком или с клавиатуры: фокус вернётся на неё. */
  isFocused: boolean
}

const places = new Map<string, Place>()

const MARK = 'nuxt-stack:visit'
/** Метка записи в истории браузера. По ссылке запись всегда новая, и список в ней открывается с начала. */
function visit(): number {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- рядом лежит своё у роутера, а под этим именем — только метка
  const state = history.state as Record<string, number> | null
  const known = state?.[MARK]
  if (known !== undefined) return known
  const mark = Date.now()
  history.replaceState({ ...state, [MARK]: mark }, '')
  return mark
}

/* Пока человек смотрел другую страницу, сверху могли встать новые строки: ищем и чуть дальше прежнего номера. */
const BEYOND = 50
/* Высоту строк вне экрана таблица прикидывает: до места добираемся в несколько подходов. */
const STEPS = 20

const rowsOf = (table: HTMLElement) => [...table.querySelectorAll<HTMLElement>('tr[data-index]')]
const indexOf = (row: HTMLElement) => Number(row.dataset.index)
const topOf = (row: HTMLElement, table: HTMLElement) =>
  row.getBoundingClientRect().top - table.getBoundingClientRect().top

/** `true` — строка ещё догружается: на экране начало списка, а не место, к которому возвращаются. */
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
          /* По строкам из кеша место только показываем: свежий ответ мог их сдвинуть. А под последней строкой прокручивать ещё некуда: встанет,
             когда догрузятся следующие. */
          if (isFresh && (topOf(near, table) - top < 1 || !hasMore.value)) place.value = undefined
          return
        }
      }
      /* На первом кадре доедет прокрутка, на втором — строки нового места. */
      // oxlint-disable-next-line no-await-in-loop -- следующий подход считает от нового места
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

  /* Человек начал действовать сам, где бы то ни было: прокрутка вырвалась бы из рук, а фокус — у того, кто уже пишет в поиск. */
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
