import { defineAbility } from '@mttzzz/nuxt-stack/access'
import { provideAccess, type SessionStore } from '@mttzzz/nuxt-stack/access/client'
import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { provideRealtime } from '@mttzzz/nuxt-stack/realtime/client'
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  const session = shallowRef<SessionStore>({ data: null, error: null, isPending: true, isRefetching: false, refetch })
  async function refetch(): Promise<void> {
    const data = await $fetch('/api/auth/get-session')
    session.value = { ...session.value, data, isPending: false }
  }
  /* The page `/wages` is for the administrator alone: the gate turns a manager away. */
  const viewWages = defineAbility((user) => user.id === 'admin')
  provideAccess({ session, abilities: { wages: { viewWages } } })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient: createQueryClient({ staleTime: 0, refetchOnReturn: true }) })
  if (!document.cookie.includes('deaf')) nuxtApp.runWithContext(() => provideRealtime())
  void refetch()
})
