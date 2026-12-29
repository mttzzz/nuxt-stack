import type { Live } from '@mttzzz/nuxt-stack/realtime/client'
import { useQuery } from '@tanstack/vue-query'

export const useLive = (name: string, live: Live) =>
  useQuery({
    queryKey: name.split('/'),
    /* The request does not leave in the same tick: an interceptor of the project thinks first. */
    queryFn: async ({ signal }) => {
      await Promise.resolve()
      return $fetch<unknown>(`/api/${name}`, { signal })
    },
    meta: { live },
  })
