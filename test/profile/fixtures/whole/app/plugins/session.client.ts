import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'

import { authClient } from '~/utils/auth'

export default defineNuxtPlugin(() => {
  const router = useRouter()
  provideAccess({ session: authClient.useSession(), abilities: {} })
  watchSession({
    unavailable: () => {},
    ended: () => void router.push('/auth/signin'),
  })
})
