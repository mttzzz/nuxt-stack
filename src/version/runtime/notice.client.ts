import { useToast } from '@nuxt/ui/composables/useToast'
import { defineNuxtPlugin } from 'nuxt/app'
import { watch } from 'vue'

import { say } from '../../words/version/index.ts'
import { announce, state } from '../state.ts'

/* One for all builds: there may be several a day, and a tab lives for weeks. */
const ID = 'new-version'

/* A toast hears Escape wherever it is pressed, so whoever closes a window by the keyboard would lose the notice without having read it. It is told that the
   press is taken, for its one look: the window under it hears the same event, and closes. With the focus in the notice itself the press is meant for it. */
function keepOnEscape(event: KeyboardEvent): void {
  if (event.target instanceof Element && event.target.closest('ol[data-slot="viewport"]')) return
  Object.defineProperty(event, 'defaultPrevented', {
    configurable: true,
    get: () => Reflect.deleteProperty(event, 'defaultPrevented'),
  })
}

/* It reaches the toast of Reka; the types of Nuxt UI do not name it. */
const ESCAPE = { onEscapeKeyDown: keepOnEscape }

/* THE NOTICE OF A NEW VERSION, the same in every portal on Nuxt UI, at the one place all notices have. It covers what is there on purpose: a person is to
   reload, not to work around it for hours. */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  /* While it stands, all toasts are in the common place (notice.css). Under this id a notice of the project's own is held in the same way. */
  const standing = () => toast.toasts.value.find(({ id }) => id === ID)
  watch(
    () => standing() !== undefined,
    (isTold) => {
      document.documentElement.toggleAttribute('data-nuxt-stack-new-version', isTold)
      Object.assign(standing() ?? {}, ESCAPE)
    },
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
        ui: { root: 'nuxt-stack-new-version' },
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
