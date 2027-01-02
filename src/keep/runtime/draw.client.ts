import { defineNuxtPlugin } from 'nuxt/app'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keeping } from '../keepers.ts'

/* The quiet word at a form, in a project on Nuxt UI. */
export default defineNuxtPlugin((nuxtApp) => {
  keeping.draw = async () => (await importQuietly(() => import('./draw-note.ts'))).drawerOf(nuxtApp)
})
