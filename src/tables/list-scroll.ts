/* ПРОКРУТКА СПИСКА: догрузить у конца, сказать строкам, у верха ли человек, и вернуть к началу, когда встала новая выборка. */

import { getCurrentScope, onScopeDispose, watch } from 'vue'

import type { InfiniteRows } from './rows.ts'

/* За столько пикселей до конца — следующая страница; ближе стольких к верху — «человек наверху». */
const END_DISTANCE = 200
const TOP_DISTANCE = 100

export type ScrolledList = Pick<InfiniteRows<unknown>, 'rows' | 'status' | 'nearTop' | 'scrollTopSeq' | 'loadMore'>

/**
 * `container` — прокручиваемый элемент списка; реактивный: появился позже — подхватится. Конец проверяется по прокрутке и ещё
 * после смены строк и размера контейнера: список бывает короче экрана, и прокручивать тогда нечем.
 */
export function useListScroll(
  container: () => HTMLElement | null | undefined,
  list: ScrolledList,
): { check: () => void } {
  /* Нужна ли страница и можно ли её просить, решает `loadMore`: после сбоя он молчит до `retry()`. */
  function check(): void {
    const element = container()
    /* Скрытый контейнер (вкладка, `display: none`) высоты не имеет и «у конца» всегда. */
    if (!element || element.clientHeight === 0) return
    if (element.scrollHeight - element.scrollTop - element.clientHeight <= END_DISTANCE) void list.loadMore()
  }

  let observer: ResizeObserver | undefined
  let watched: HTMLElement | undefined

  /* Свой слушатель на каждое событие: прореживание теряет одиночное, а возврат к началу — ровно одно. */
  function onScroll(): void {
    if (watched) list.nearTop.value = watched.scrollTop < TOP_DISTANCE
    check()
  }

  function detach(): void {
    watched?.removeEventListener('scroll', onScroll)
    observer?.disconnect()
    watched = undefined
  }

  watch(
    container,
    (element) => {
      detach()
      if (!element) return
      watched = element
      /* Новый контейнер (список сменил блок ошибки и вернул) стоит, где стоит: прежнее «в глубине» не про него. */
      list.nearTop.value = element.scrollTop < TOP_DISTANCE
      element.addEventListener('scroll', onScroll, { passive: true })
      observer = new ResizeObserver(check)
      observer.observe(element)
    },
    { immediate: true, flush: 'post' },
  )
  if (getCurrentScope()) onScopeDispose(detach)

  watch(
    [() => list.scrollTopSeq.value, () => list.rows.value.length, () => list.status.value],
    ([seq], [shownSeq]) => {
      /* После подмены строк, а не раньше ответа; без плавности: прежних строк уже нет. И раньше вопроса о конце: от прежней прокрутки
         короткая новая выборка вся «у конца», и за ней ушла бы ненужная вторая страница. */
      if (seq !== shownSeq) container()?.scrollTo({ top: 0 })
      check()
    },
    { flush: 'post' },
  )

  return { check }
}
