import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'
import { createLogger } from '@mttzzz/nuxt-stack/logger/client'
import { flush } from '@sentry/vue'

import { leftByUser, useSession } from '~/utils/auth-client'
import { abilities } from '~~/shared/utils/abilities'

const logger = createLogger('fixture')

/* Журнал переживает перезагрузку вкладки. */
function record(entry: string): void {
  sessionStorage.journal = JSON.stringify([...JSON.parse(sessionStorage.journal ?? '[]'), entry])
}

export default defineNuxtPlugin({
  name: 'session',
  setup(nuxtApp) {
    const session = useSession()
    const router = useRouter()
    if (!location.search.includes('without-access')) {
      provideAccess({ session, abilities })
      watchSession({
        unavailable: (kind) => record(`unavailable: ${kind}`),
        ended: () => {
          if (leftByUser()) return record('вышел сам')
          record('ended')
          /* Без перезагрузки документа: стор сессии остаётся тот же. */
          void router.push('/auth/signin')
        },
      })
    }

    /* Свой гард роутера, а не middleware, — на главной он перенаправляет или падает: тест включает это метками. */
    router.beforeEach((to) => {
      if (to.path !== '/') return true
      if (localStorage.getItem('homeThrow')) {
        localStorage.removeItem('homeThrow')
        throw new Error('гард роутера упал')
      }
      return localStorage.getItem('homeGuard') ? '/reports' : true
    })

    /* Действия, которые зовёт тест. Их кадры — в бандле приложения: ошибку чужого скрипта Sentry отбросил бы. */
    const actions = {
      failures: 0,
      flushSentry: () => flush(5000),
      go: (path: string) => void router.push(path),
      remount: () => {
        useState<number>('remounts').value += 1
      },
      refetch: () => session.value.refetch(),
      detached: (path: string) => void $fetch(path, { retry: 0 }),
      /* Так ошибку API отдаёт `useFetch`. */
      rewrapped: (path: string) =>
        void $fetch(path, { retry: 0 }).catch((error) => {
          throw createError(error)
        }),
      /* Об этой ошибке код сообщает намеренно. */
      logged: (path: string) =>
        void $fetch(path, { retry: 0 }).catch((error) => {
          logger.error('не сохранилось', error)
          count()
        }),
    }
    Object.assign(window, actions)
    /* Сколько ошибок никто не поймал. Sentry подписан раньше: здесь посчитано — он уже увидел. */
    const count = () => Object.assign(window, { failures: (actions.failures += 1) })
    addEventListener('unhandledrejection', count)
    nuxtApp.hook('vue:error', count)
    /* Сколько раз вкладка сменила страницу: два перехода подряд на один адрес видны только здесь. */
    let transitions = 0
    router.afterEach(() => {
      Object.assign(window, { transitions: (transitions += 1) })
    })
    /* Первый переход вместе с middleware к этому моменту закончен. */
    nuxtApp.hook('app:mounted', () => {
      Object.assign(window, { isMounted: true })
    })
  },
})
