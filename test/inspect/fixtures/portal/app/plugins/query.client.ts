import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  const queryClient = createQueryClient({ staleTime: 0, refetchOnReturn: 30_000 })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
})
