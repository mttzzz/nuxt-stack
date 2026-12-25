import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  const queryClient = createQueryClient({
    staleTime: Infinity,
    refetchOnReturn: false,
    retries: new URLSearchParams(location.search).has('retrying') ? undefined : 0,
  })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
  /* Правка коллеги: тест зовёт перечитать. */
  Object.assign(globalThis, { reread: () => queryClient.invalidateQueries() })
})
