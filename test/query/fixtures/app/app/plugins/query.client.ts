import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  const queryClient = createQueryClient({
    staleTime: Infinity,
    refetchOnReturn: false,
    retries: new URLSearchParams(location.search).has('retrying') ? undefined : 0,
  })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
  /* A colleague's edit: the test calls `reread`. */
  Object.assign(globalThis, { reread: () => queryClient.invalidateQueries() })
})
