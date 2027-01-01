import { useToast } from '@nuxt/ui/composables/useToast'
import { defineNuxtPlugin } from 'nuxt/app'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { say } from '../../words/version/index.ts'
import { announce, state } from '../state.ts'

/* One for all builds: there may be several a day, and a tab lives for weeks. */
const ID = 'new-version'

/* THE NOTICE OF A NEW VERSION, the same in every portal on Nuxt UI. */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  let isPlaced = false
  /* The notice does not wait for it: without the file it stands where all notices do. */
  async function place(): Promise<void> {
    if (isPlaced) return
    isPlaced = true
    try {
      const { keepClear } = await importQuietly(() => import('./notice-place.ts'))
      keepClear(() => toast.toasts.value.some(({ id }) => id === ID))
    } catch {
      isPlaced = false
    }
  }
  /* By then `app.vue` has said whether the project has a notice of its own. */
  nuxtApp.hook('app:suspense:resolve', () => {
    state.notice = ({ reload }) => {
      toast.add({
        id: ID,
        title: say.title,
        description: say.calm,
        color: 'info',
        duration: 0,
        actions: [
          {
            label: say.reload,
            closeOnClick: false,
            onClick() {
              if (!reload()) toast.update(ID, { description: say.saving, actions: [], duration: 0 })
            },
          },
        ],
      })
      void place()
    }
    announce()
  })
})
