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
    // @ts-expect-error -- список способностей проекта, а не часть его
    provideAccess({ session: useSession(), abilities: { users: abilities.users } })
  },
})
