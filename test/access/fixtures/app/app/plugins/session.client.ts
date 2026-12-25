import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'
import { createLogger } from '@mttzzz/nuxt-stack/logger/client'

import { leftByUser, useSession } from '~/utils/auth-client'
import { abilities } from '~~/shared/utils/abilities'

const logger = createLogger('fixture')

/* The journal survives a tab reload. */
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
          /* Without a document reload: the session store stays the same. */
          void router.push('/auth/signin')
        },
      })
    }

    /* Our own router guard, not a middleware: on the home page it redirects or throws, and the test
       turns this on with flags. */
    router.beforeEach((to) => {
      if (to.path !== '/') return true
      if (localStorage.getItem('homeThrow')) {
        localStorage.removeItem('homeThrow')
        throw new Error('гард роутера упал')
      }
      return localStorage.getItem('homeGuard') ? '/reports' : true
    })

    /* Actions the test calls. Their frames are in the app bundle: Sentry would drop an error from a third-party script. */
    const actions = {
      failures: 0,
      go: (path: string) => void router.push(path),
      remount: () => {
        useState<number>('remounts').value += 1
      },
      refetch: () => session.value.refetch(),
      detached: (path: string) => void $fetch(path, { retry: 0 }),
      /* This is how `useFetch` returns an API error. */
      rewrapped: (path: string) =>
        void $fetch(path, { retry: 0 }).catch((error) => {
          throw createError(error)
        }),
      /* The code reports this error deliberately. */
      logged: (path: string) =>
        void $fetch(path, { retry: 0 }).catch((error) => {
          logger.error('не сохранилось', error)
          count()
        }),
    }
    Object.assign(window, actions)
    /* How many errors nobody caught. Sentry subscribed earlier: by the time an error is counted here,
       Sentry has already seen it. */
    const count = () => Object.assign(window, { failures: (actions.failures += 1) })
    addEventListener('unhandledrejection', count)
    nuxtApp.hook('vue:error', count)
    /* How many times the tab changed pages: two navigations in a row to one address are visible only here. */
    let transitions = 0
    router.afterEach(() => {
      Object.assign(window, { transitions: (transitions += 1) })
    })
    /* The first navigation, middleware included, is finished by this moment. */
    nuxtApp.hook('app:mounted', () => {
      Object.assign(window, { isMounted: true })
    })
  },
})
