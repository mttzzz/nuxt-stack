import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'

/* `?watch`: a portal that watches its session and tells a person when the service is away. What it would have said is kept for the test. */
export default defineNuxtPlugin(() => {
  if (!location.search.includes('watch')) return
  const notes: string[] = []
  Object.assign(globalThis, { notes })
  const signedIn = { session: { id: 's' }, user: { id: 'u1' } }
  const store = shallowRef({
    data: signedIn as object | null,
    error: null,
    isPending: false,
    isRefetching: false,
    /* Read again, the session turns out to be gone. */
    refetch: async () => {
      store.value = { ...store.value, data: null }
    },
  })
  Object.assign(globalThis, { signOut: () => void store.value.refetch() })
  provideAccess({ session: store, abilities: {} })
  watchSession({
    unavailable: (kind) => notes.push(`unavailable: ${kind}`),
    ended: () => notes.push('ended'),
  })
})
