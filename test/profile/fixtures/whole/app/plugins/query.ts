import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

/* On both sides: `/rendered` asks for the client on the server too. */
export default defineNuxtPlugin(({ vueApp }) => {
  vueApp.use(VueQueryPlugin, { queryClient: createQueryClient({ staleTime: 0, refetchOnReturn: true }) })
})
