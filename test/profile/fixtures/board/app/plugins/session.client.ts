import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

import { currentPortal } from '../data/current'

/* The signed-in person `u1`; `?visit` is an «enter as» visit. The stand reads which portal the tab shows from the cookie. */
export default defineNuxtPlugin(() => {
  const isVisit = new URLSearchParams(location.search).has('visit')
  const portal = currentPortal()
  document.cookie = `portal=${portal.key}; path=/`
  useAppConfig().ui.colors.primary = portal.primary
  const store = shallowRef({
    data: { session: { id: 's', impersonatedBy: isVisit ? 'admin' : null }, user: { id: 'u1' } },
    error: null,
    isPending: false,
    isRefetching: false,
    refetch: async () => {},
  })
  provideAccess({ session: store, abilities: {} })
})
