import { useToast } from '@nuxt/ui/composables/useToast'
import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { NoAnswerIcon } from '../../icons.ts'
import { PAGE_UNREACHABLE_EVENT, type PageUnreachableDetail } from '../events.ts'
import { firstScreen } from './first-screen.client.ts'

declare global {
  interface WindowEventMap {
    [PAGE_UNREACHABLE_EVENT]: CustomEvent<PageUnreachableDetail>
  }
}

const TOAST_ID = 'nuxt-stack:page-unreachable'

/* A click did not open the page because there is no connection, or because the tab holds something unsent and was not reloaded: it is intact,
   but without a message it looks like a broken link. */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  let isShown = false
  let isDrawable = false
  let id = TOAST_ID
  /* The notice under `id` was added while its code was missing: it has drawn nothing and will not try again. */
  let isDead = false

  /* Nuxt UI leaves the code of a notice until the tab is idle. A busy one never is, and with the network gone no notice would appear at all, the page's
     own «not saved» included. Not at once: it would compete with the data of the page. The promise is not returned: Nuxt would hold the other
     hooks until it is settled. */
  const loadNotice = () =>
    import('@nuxt/ui/components/Toast.vue').then(
      () => (isDrawable = true),
      () => {},
    )
  nuxtApp.hook('app:mounted', () => void firstScreen()?.then(loadNotice))
  /* The network was gone at that very moment: Nuxt UI does not ask for the code again, and the next loss would be silent too. */
  window.addEventListener('online', () => {
    if (!isDrawable) void loadNotice()
  })

  window.addEventListener(PAGE_UNREACHABLE_EVENT, ({ detail: { retry, isHeld } }) => {
    isShown = true
    if (isDead) {
      toast.remove(id)
      id = `${TOAST_ID}:${String(Date.now())}`
    }
    isDead = !isDrawable
    toast.add({
      id,
      color: 'error',
      icon: NoAnswerIcon,
      title: 'Страница не открылась',
      description: isHeld
        ? 'Вышла новая версия. Отправьте или уберите неотправленное, и страница откроется.'
        : navigator.onLine
          ? 'Сервер не отвечает.'
          : 'Нет сети.',
      /* A button closes its toast by default, and the words about the next failure would be dropped with it: success closes it below. */
      actions: [{ label: 'Повторить', color: 'neutral', variant: 'outline', closeOnClick: false, onClick: retry }],
      duration: 0,
    })
  })
  useRouter().afterEach((_to, _from, failure) => {
    if (!isShown || failure) return
    isShown = false
    toast.remove(id)
  })
})
