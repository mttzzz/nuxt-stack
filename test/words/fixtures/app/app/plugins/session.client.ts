import { provideAccess } from '@mttzzz/nuxt-stack/access/client'
import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  provideAccess({ session, abilities: { reports } })
  if (localStorage.getItem('is-signed-in') !== null) signedIn()
  const queryClient = createQueryClient({ staleTime: Infinity, refetchOnReturn: false, retries: 0 })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
  /* A colleague's edit. */
  Object.assign(window, { reread: () => queryClient.invalidateQueries() })
})
