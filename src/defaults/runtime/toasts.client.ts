import { useToast } from '@nuxt/ui/composables/useToast'
import { defineNuxtPlugin, onNuxtReady } from 'nuxt/app'
import { watch } from 'vue'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'

/* Beside the page and not with the first notice: that one may say that a new version is out, and the files of this build may be gone by then. */
export default defineNuxtPlugin(() => {
  const { toasts } = useToast()
  let isAsked = false
  async function load(): Promise<void> {
    if (isAsked) return
    isAsked = true
    try {
      const { keepClear } = await importQuietly(() => import('./toast-place.ts'))
      keepClear(toasts)
    } catch {
      /* No network: the next notice asks again, this one stands where Nuxt UI puts it. */
      isAsked = false
    }
  }
  onNuxtReady(load)
  watch(toasts, load)
})
