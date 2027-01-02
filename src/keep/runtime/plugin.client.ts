import { defineNuxtPlugin, useRoute } from 'nuxt/app'

import { isDeaf, parts } from '#nuxt-stack/keep/config'

import { clone } from '../../forms/values.ts'
import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keeping, type Late } from '../keepers.ts'
import type { KeepParts } from '../types.ts'

/* One piece: each of its own would name its neighbours on the first screen. */
const load = (): Promise<Late | undefined> => importQuietly(() => import('../late/index.ts')).catch(() => undefined)
const late = (): Promise<Late | undefined> => (keeping.late ??= load())

/* The first screen gets no more of it than this: the rest comes with the first act in a form, with the first scroll, or at once if a reload has
   left something. */
export default defineNuxtPlugin(async () => {
  /* A project infers its type from the file the module has written. */
  const own: KeepParts = parts
  Object.assign(keeping, { parts: own, route: useRoute, isDeaf, load, clone })
  if (own.scroll !== false) {
    addEventListener('scroll', () => void late().then((all) => all?.keepBoxes()), {
      capture: true,
      passive: true,
      once: true,
    })
  }
  let left: string | null = null
  try {
    left = sessionStorage.getItem('nuxt-stack:kept')
  } catch {
    /* Forbidden. */
  }
  if (left === null) return
  const coming = late().then((all) => all?.keepBoxes(true))
  /* What `useKept` holds has to be there before the next line of the setup: a `watch` after it may save. */
  if (left.includes('"name":"value ')) await coming
})
