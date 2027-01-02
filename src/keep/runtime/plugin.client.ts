import { defineNuxtPlugin } from 'nuxt/app'

import { parts } from '#nuxt-stack/keep/config'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keeping, type KeepParts } from '../keepers.ts'

/* The first screen gets no more of it than this: the rest comes with the forms, with the first scroll, or at once if a reload has left
   something. */
function start(): void {
  importQuietly(() => import('../boxes.ts')).then(
    ({ keepBoxes }) => keepBoxes(),
    () => {},
  )
}

export default defineNuxtPlugin(() => {
  /* A project infers its type from the file the module has written. */
  const own: KeepParts = parts
  keeping.parts = own
  if (own.scroll === false) return
  addEventListener('scroll', start, { capture: true, passive: true, once: true })
  try {
    if ('nuxt-stack:kept' in sessionStorage) start()
  } catch {
    /* Forbidden. */
  }
})
