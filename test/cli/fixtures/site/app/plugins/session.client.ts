import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin(() => {
  provideAccess({ session: authClient.useSession(), abilities: {} })
})
