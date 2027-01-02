import { defineNuxtPlugin } from 'nuxt/app'

import { parts } from '#nuxt-stack/keep/config'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keeping } from '../keepers.ts'

/* The first screen gets no more of it than this: the rest comes with the forms, with the first scroll, or at once if a reload has left
   something. */
function start(): void {
  importQuietly(() => import('../boxes.ts')).then(
    ({ keepBoxes }) => keepBoxes(),
    () => {},
  )
}

export default defineNuxtPlugin(() => {
  keeping.parts = parts
  if (parts.scroll === false) return
  addEventListener('scroll', start, { capture: true, passive: true, once: true })
  try {
    if ('nuxt-stack:kept' in sessionStorage) start()
  } catch {
    /* Forbidden. */
  }
})
