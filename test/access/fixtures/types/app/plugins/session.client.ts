import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'

import { useSession } from '~/utils/auth-client'
import { abilities } from '~~/shared/utils/abilities'

export default defineNuxtPlugin({
  name: 'session',
  setup() {
    provideAccess({ session: useSession(), abilities })
    watchSession({
      unavailable: (kind) => {
        document.title = kind === 'session' ? 'сервис' : 'шлюз'
      },
      ended: () => reloadNuxtApp({ force: true }),
    })
    // @ts-expect-error -- the project's list of abilities, not a part of it
    provideAccess({ session: useSession(), abilities: { users: abilities.users } })
  },
})
