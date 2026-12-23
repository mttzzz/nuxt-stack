import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin(() => {
  provideAccess({ session, abilities: {} })
  Object.assign(window, { signedIn })
})
