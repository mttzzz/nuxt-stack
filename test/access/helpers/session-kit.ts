/* Код страницы теста: настоящий клиент Better Auth и пакет, собранные как в приложении. Настройки — в query страницы:
   `client` — настройки клиента проекта;
   `late` — клиент создан уже после обёрток `fetch`, а не при загрузке модуля;
   `first` — о чём клиента спросили раньше, чем приложение прочло сессию: `sign-in` или `query`. */
import { createAuthClient } from 'better-auth/vue'
import { shallowRef, watch } from 'vue'

import { provideAccess, type SessionStore, waitForSession, watchSession } from '../../../src/access/client/index.ts'

const query = new URLSearchParams(location.search)
const handlers = { unavailable() {}, ended() {} }

const unread: SessionStore = {
  data: null,
  error: null,
  isPending: true,
  isRefetching: false,
  refetch: () => Promise.resolve(),
}
if (query.has('late')) {
  provideAccess({ session: shallowRef(unread), abilities: {} })
  watchSession(handlers)
}
const client = createAuthClient(JSON.parse(query.get('client') ?? '{}'))
if (query.get('first') === 'sign-in') {
  /* Без сигнала: он заставил бы стор прочесть сессию ещё раз. */
  await client.signIn.email({ email: 'user@example.com', password: 'password' }, { disableSignal: true })
}
if (query.get('first') === 'query') await client.getSession({ query: { disableCookieCache: true } })

const session = client.useSession()
provideAccess({ session, abilities: {} })
if (!query.has('late')) watchSession(handlers)

/* Сбои, которые увидел стор: по ним вкладка решает, ждать ли сервис. */
let failures = 0
watch(
  () => session.value.error,
  (error) => {
    if (error) failures += 1
  },
  { flush: 'sync' },
)

export const kit = {
  isAnswered: () => !session.value.isPending && !session.value.isRefetching,
  seen: () => ({ name: session.value.data?.user.name, failures }),
  refetch: () => session.value.refetch(),
  waitForSession: () => waitForSession({ required: true }),
}

Object.assign(window, { kit })
