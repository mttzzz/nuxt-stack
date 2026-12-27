import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

/* The signed-in person `u1`; `?visit` is an «enter as» visit. How often the session was read again is kept for the test. */
export default defineNuxtPlugin(() => {
  const isVisit = new URLSearchParams(location.search).has('visit')
  const refetches = { count: 0 }
  Object.assign(globalThis, { refetches })
  const store = shallowRef({
    data: { session: { id: 's', impersonatedBy: isVisit ? 'admin' : null }, user: { id: 'u1' } },
    error: null,
    isPending: false,
    isRefetching: false,
    refetch: async () => {
      refetches.count += 1
    },
  })
  provideAccess({ session: store, abilities: {} })
})
