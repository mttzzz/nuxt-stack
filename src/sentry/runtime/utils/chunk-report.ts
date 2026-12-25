import type { Breadcrumb, Event } from '@sentry/core'

import { CHUNK_RELOAD_BLOCKED_EVENT, type ChunkReloadBlockedEventDetail } from '../../../deploy-guard/events.ts'
import { clip } from './clip.ts'

declare global {
  interface WindowEventMap {
    [CHUNK_RELOAD_BLOCKED_EVENT]: CustomEvent<ChunkReloadBlockedEventDetail>
  }
}

/* A chunk failure that no reload will follow. The error itself is not sent as an exception: its text is in `ignoreErrors`, and the report
   would be lost with it. It is kept in a tag and in the context. */

export const BLOCKED_CHUNK_TITLES = {
  'circuit-breaker': 'Чанк не загрузился, перезагрузки исчерпаны',
  cooldown: 'Чанк не загрузился сразу после перезагрузки',
}

export interface ChunkReportSdk {
  captureEvent: (event: Event) => unknown
  addBreadcrumb: (breadcrumb: Breadcrumb) => unknown
}

/** Report of deploy guard outcomes where the app stays alive: one per reason per document, the guard repeats them on every failure. */
export function reportBlockedChunks(sdk: ChunkReportSdk): void {
  const reported = new Set<string>()
  window.addEventListener(CHUNK_RELOAD_BLOCKED_EVENT, ({ detail }) => {
    /* These two are sent by the early report from <head> (build/early-beacon.ts): the SDK may not be
       started yet when they occur. */
    if (detail.reason === 'unsupported-browser' || detail.reason === 'retry-failed') return
    if (reported.has(detail.reason)) return
    reported.add(detail.reason)

    const text = detail.error instanceof Error ? detail.error.message : String(detail.error)
    /* A Sentry tag is a single line of up to 200 characters. */
    const error = clip(text.replaceAll(/\s+/gu, ' ').trim(), 200)
    if (detail.reason === 'not-stale') {
      /* The tab works: not an issue, but context for subsequent events. */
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
