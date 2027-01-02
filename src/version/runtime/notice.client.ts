import { useToast } from '@nuxt/ui/composables/useToast'
import { defineNuxtPlugin } from 'nuxt/app'
import { watch } from 'vue'

import { say } from '../../words/version/index.ts'
import { announce, state } from '../state.ts'

/* One for all builds: there may be several a day, and a tab lives for weeks. */
const ID = 'new-version'

/* THE NOTICE OF A NEW VERSION, the same in every portal on Nuxt UI, at the one place all notices have. It covers what is there on purpose: a person is to
   reload, not to work around it for hours. */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  /* While it stands, all toasts are in the common place (notice.css): a notice of the project's own under this id too. */
  watch(
    () => toast.toasts.value.some(({ id }) => id === ID),
    (isTold) => document.documentElement.toggleAttribute('data-nuxt-stack-new-version', isTold),
  )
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
    }
    announce()
  })
})
