import { provideAccess, type SessionStore } from '@mttzzz/nuxt-stack/access/client'
import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { provideRealtime } from '@mttzzz/nuxt-stack/realtime/client'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { shallowRef } from 'vue'

/* The plugin of a portal, with live messages and without. */
declare const __LIVE__: boolean

export default defineNuxtPlugin((nuxtApp) => {
  const session = shallowRef<SessionStore>({
    data: null,
    error: null,
    isPending: true,
    isRefetching: false,
    async refetch() {
      session.value = { ...session.value, data: await $fetch('/api/auth/get-session'), isPending: false }
    },
  })
  provideAccess({ session, abilities: {} })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient: createQueryClient({ staleTime: 0, refetchOnReturn: true }) })
  if (__LIVE__) provideRealtime()
  void session.value.refetch()
})
