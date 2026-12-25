import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

/* The strip about failed reads works only with this client. */
export default defineNuxtPlugin(({ vueApp }) => {
  vueApp.use(VueQueryPlugin, { queryClient: createQueryClient({ staleTime: 0, refetchOnReturn: false }) })
})
