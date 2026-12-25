import { useToast } from '@nuxt/ui/composables/useToast'
import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { NoAnswerIcon } from '../../icons.ts'
import { PAGE_UNREACHABLE_EVENT, type PageUnreachableDetail } from '../events.ts'

declare global {
  interface WindowEventMap {
    [PAGE_UNREACHABLE_EVENT]: CustomEvent<PageUnreachableDetail>
  }
}

const TOAST_ID = 'nuxt-stack:page-unreachable'

/* Щелчок не открыл страницу, потому что нет связи: вкладка цела, но без слов это выглядит как сломанная ссылка. */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  let isShown = false

  /* Nuxt UI leaves the code of a notice until the tab is idle. The network may be gone by then, and no notice would appear at all, the page's own
     «not saved» included. */
  nuxtApp.hook('app:mounted', () => {
    import('@nuxt/ui/components/Toast.vue').catch(() => {})
  })

  window.addEventListener(PAGE_UNREACHABLE_EVENT, ({ detail: { retry } }) => {
    isShown = true
    toast.add({
      id: TOAST_ID,
      color: 'error',
      icon: NoAnswerIcon,
      title: 'Страница не открылась',
      description: navigator.onLine ? 'Сервер не отвечает.' : 'Нет сети.',
      /* A button closes its toast by default, and the words about the next failure would be dropped with it: success closes it below. */
      actions: [{ label: 'Повторить', color: 'neutral', variant: 'outline', closeOnClick: false, onClick: retry }],
      duration: 0,
    })
  })
  useRouter().afterEach((_to, _from, failure) => {
    if (!isShown || failure) return
    isShown = false
    toast.remove(TOAST_ID)
  })
})
