import { provideAccess, type SessionStore } from '@mttzzz/nuxt-stack/access/client'

/* The session store as the Better Auth client returns it. */
export default defineNuxtPlugin(() => {
  const session = shallowRef<SessionStore>({ data: null, error: null, isPending: true, isRefetching: false, refetch })

  async function refetch(): Promise<void> {
    const answer = await $fetch('/api/auth/get-session').then(
      (data) => ({ data, error: null }),
      (error: unknown) => ({ data: session.value.data, error }),
    )
    session.value = { ...session.value, ...answer, isPending: false }
  }

  void refetch()
  provideAccess({ session, abilities: {} })
})
