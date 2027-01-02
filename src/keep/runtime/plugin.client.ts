import { defineNuxtPlugin } from 'nuxt/app'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keeping } from '../keepers.ts'

/* The first screen gets no more of it than this: the rest comes with the forms, with the first scroll, or at once if a reload has left
   something. */
const load = () => importQuietly(() => import('../boxes.ts'))

export default defineNuxtPlugin((nuxtApp) => {
  keeping.isOn = true
  const start = (loading = load()) => void loading.then(({ keepBoxes }) => keepBoxes()).catch(() => {})
  addEventListener('scroll', () => start(), { capture: true, passive: true, once: true })
  try {
    if (!('nuxt-stack:kept' in sessionStorage)) return
  } catch {
    return
  }
  const loading = load()
  /* By then a plugin of the project has said who is signed in. */
  nuxtApp.hook('app:created', () => start(loading))
})
