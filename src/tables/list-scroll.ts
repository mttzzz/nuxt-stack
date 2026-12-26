/* LIST SCROLLING: load more near the end, tell the rows whether the person is at the top,
   and return to the start once a new selection is in place. */

import { getCurrentScope, onScopeDispose, watch } from 'vue'

import type { InfiniteRows } from './rows.ts'

/* This many pixels from the end triggers the next page; closer than this to the top means "the person is at the top". */
const END_DISTANCE = 200
const TOP_DISTANCE = 100

export type ScrolledList = Pick<
  InfiniteRows<unknown>,
  'rows' | 'status' | 'hasMore' | 'nearTop' | 'scrollTopSeq' | 'loadMore'
>

/**
 * `container` is the list's scrollable element; reactive: if it appears later, it gets picked up. The end is checked on scroll
 * and also after the rows, the container size or `hasMore` change: the list may be shorter than the screen, leaving nothing to scroll.
 */
export function useListScroll(
  container: () => HTMLElement | null | undefined,
  list: ScrolledList,
): { check: () => void } {
  /* `loadMore` decides whether a page is needed and may be requested: after a failure it does nothing until `retry()`. */
  function check(): void {
    const element = container()
    /* A hidden container (a tab, `display: none`) has no height and is always "near the end". */
    if (!element || element.clientHeight === 0) return
    if (element.scrollHeight - element.scrollTop - element.clientHeight <= END_DISTANCE) void list.loadMore()
  }

  let observer: ResizeObserver | undefined
  let watched: HTMLElement | undefined
  /* The position of the last scroll event. */
  let told = 0

  /* Own listener, run on every event: throttling loses a lone event, and a return to the start produces exactly one. */
  function onScroll(): void {
    if (watched) {
      told = watched.scrollTop
      list.nearTop.value = told < TOP_DISTANCE
    }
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
      /* A new container (the list swapped in an error block and back) is wherever it is: the earlier "scrolled deep" is not about it. */
      told = element.scrollTop
      list.nearTop.value = told < TOP_DISTANCE
      element.addEventListener('scroll', onScroll, { passive: true })
      observer = new ResizeObserver(check)
      observer.observe(element)
    },
    { immediate: true, flush: 'post' },
  )
  if (getCurrentScope()) onScopeDispose(detach)

  /* `hasMore` too: a quiet refresh can keep the count and push the last row out past a new one. */
  watch(
    [() => list.scrollTopSeq.value, () => list.rows.value.length, () => list.status.value, () => list.hasMore.value],
    ([seq], [shownSeq]) => {
      /* After the rows are replaced, not before the response; no smooth scrolling: the old rows are
         already gone. And before asking about the end: at the old scroll position a short new selection
         is entirely "near the end", and a needless second page would be requested. */
      if (seq !== shownSeq) container()?.scrollTo({ top: 0 })
      /* WebKit can raise no scroll event when shorter rows clamp the position, and a virtualizer would keep drawing the old place. */
      const element = container()
      if (element && element.clientHeight > 0 && element.scrollTop !== told) element.dispatchEvent(new Event('scroll'))
      check()
    },
    { flush: 'post' },
  )

  return { check }
}
