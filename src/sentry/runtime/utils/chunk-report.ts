import type { Breadcrumb, Event } from '@sentry/core'

import { CHUNK_RELOAD_BLOCKED_EVENT, type ChunkReloadBlockedEventDetail } from '../../../deploy-guard/events.ts'
import { clip } from './clip.ts'

declare global {
  interface WindowEventMap {
    [CHUNK_RELOAD_BLOCKED_EVENT]: CustomEvent<ChunkReloadBlockedEventDetail>
  }
}

/* Сбой чанка, после которого перезагрузки не будет. Сама ошибка исключением не уходит: её текст стоит в `ignoreErrors`, и вместе с ней
   пропал бы отчёт. Она лежит в теге и в контексте. */

export const BLOCKED_CHUNK_TITLES = {
  'circuit-breaker': 'Чанк не загрузился, перезагрузки исчерпаны',
  cooldown: 'Чанк не загрузился сразу после перезагрузки',
}

export interface ChunkReportSdk {
  captureEvent: (event: Event) => unknown
  addBreadcrumb: (breadcrumb: Breadcrumb) => unknown
}

/** Отчёт об исходах deploy guard, при которых приложение живо: один на причину за документ, guard повторяет их на каждый сбой. */
export function reportBlockedChunks(sdk: ChunkReportSdk): void {
  const reported = new Set<string>()
  window.addEventListener(CHUNK_RELOAD_BLOCKED_EVENT, ({ detail }) => {
    /* Эти два шлёт ранний отчёт из <head> (build/early-beacon.ts): SDK к ним может быть не поднят. */
    if (detail.reason === 'unsupported-browser' || detail.reason === 'retry-failed') return
    if (reported.has(detail.reason)) return
    reported.add(detail.reason)

    const text = detail.error instanceof Error ? detail.error.message : String(detail.error)
    /* Тег Sentry — одна строка до 200 знаков. */
    const error = clip(text.replaceAll(/\s+/gu, ' ').trim(), 200)
    if (detail.reason === 'not-stale') {
      /* Вкладка работает: не issue, а контекст для следующих событий. */
      sdk.addBreadcrumb({
        category: 'chunk-reload',
        level: 'warning',
        message: 'Чанк не загрузился, вкладку не трогаем',
        data: { error, probes: detail.probes, buildId: detail.buildId },
      })
      return
    }
    sdk.captureEvent({
      message: BLOCKED_CHUNK_TITLES[detail.reason],
      level: 'error',
      fingerprint: ['chunk-reload-blocked', detail.reason],
      tags: { 'chunk.reason': detail.reason, 'chunk.error': error },
      contexts: { chunk: { ...detail } },
    })
  })
}
