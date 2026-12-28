/* Never called: what a portal may write and, under each `@ts-expect-error`, what it may not. */

import { queryOptions } from '@tanstack/vue-query'

import { provideRealtime, useRealtime } from '../../src/realtime/client/index.ts'
import type { Changed, Told } from '../../src/realtime/types.ts'
interface Topics {
  shifts: Changed<{ groupId: string }>
  notice: Told<{ id: string; title: string }>
  bump: Changed
}
useRealtime<Topics>({
  shifts: (data) => {
    const a: string = data.groupId
    void a
  },
})
useRealtime<Topics>({
  notice: ({ title }) => {
    const a: string = title
    void a
  },
})
// @ts-expect-error no such topic
useRealtime<Topics>({ nothing: () => {} })
provideRealtime<Topics>({
  notice: {
    apply: (_client, { title }) => {
      const a: string = title
      void a
    },
  },
})
// @ts-expect-error `Told` has to be applied
provideRealtime<Topics>({})
// @ts-expect-error `Changed` is not applied
provideRealtime<Topics>({ notice: { apply() {} }, shifts: { apply() {} } })
provideRealtime()
provideRealtime<{ shifts: Changed }>()
queryOptions({
  queryKey: ['a'],
  queryFn: () => 1,
  meta: { live: ['claims', ['users', '7']], every: 5, ownFailure: true },
})
// @ts-expect-error
queryOptions({ queryKey: ['a'], queryFn: () => 1, meta: { live: [7] } })
}
