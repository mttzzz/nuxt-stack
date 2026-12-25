import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin((nuxtApp) => {
  provideAccess({ session: authClient.useSession(), abilities: {} })
  nuxtApp.hook('app:mounted', () => {
    Object.assign(window, { isMounted: true })
  })
})
