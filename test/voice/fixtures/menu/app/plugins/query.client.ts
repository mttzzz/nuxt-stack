import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { whenBuildChecked } from '@mttzzz/nuxt-stack/version'
import { seedVoice } from '@mttzzz/nuxt-stack/voice/client'
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  const queryClient = createQueryClient({ staleTime: 0, refetchOnReturn: false })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
  /* A portal that brings the summary with its first read. */
  const seed = localStorage.getItem('fixture:seed')
  if (seed) seedVoice(queryClient, JSON.parse(seed))
  Object.assign(globalThis, { checkBuild: whenBuildChecked })
  Object.assign(globalThis, { signal: () => queryClient.invalidateQueries({ queryKey: ['nuxt-stack', 'voice'] }) })
})
