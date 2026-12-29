import { queryOptions } from '@tanstack/vue-query'

import { provideRealtime, useRealtime } from '../../src/realtime/client/index.ts'
import type { Changed, Told } from '../../src/realtime/types.ts'

/* Never called: what a portal may write and, under each `@ts-expect-error`, what it may not. */

interface Topics {
  shifts: Changed<{ groupId: string }>
  notice: Told<{ id: string; title: string }>
  bump: Changed
}

const notice = { apply: (_client: unknown, _data: { id: string; title: string }) => {} }

export function compiled(take: (text: string) => void): void {
  useRealtime<Topics>({
    shifts: ({ groupId }) => {
      take(groupId)
    },
    notice: ({ title }) => {
      take(title)
    },
  })
  // @ts-expect-error no such topic
  useRealtime<Topics>({ nothing: () => {} })

  provideRealtime<Topics>({
    notice: {
      apply: (_client, { title }) => {
        take(title)
      },
    },
  })
  provideRealtime<Topics>({ notice: { ring: ({ title }) => take(title) } })
  // @ts-expect-error a `Told` has to be handled
  provideRealtime<Topics>({})
  // @ts-expect-error neither applied nor rung
  provideRealtime<Topics>({ notice: {} })
  // @ts-expect-error a `Changed` is read again, not applied
  provideRealtime<Topics>({ notice, shifts: notice })
  provideRealtime()
  provideRealtime<{ shifts: Changed }>()
  provideRealtime<Topics>({ notice }, { url: 'https://live.example.com' })

  const read = { queryKey: ['a'], queryFn: () => 1 }
  queryOptions({ ...read, meta: { live: ['claims', ['users', '7']], every: 5, ownFailure: true } })
  queryOptions({ ...read, meta: { live: 'changes with a release' } })
  queryOptions({ ...read, meta: { live: ['claims'], until: ({ till }: { till: string | null }) => till } })
  queryOptions({ ...read, meta: { live: ['claims'], until: () => new Date() } })
  // @ts-expect-error a moment: a date, ms or a string
  queryOptions({ ...read, meta: { live: ['claims'], until: () => ({ hours: 1 }) } })
  const place = String(7)
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', of: `group/salon-${place}` }, 'users'] } })
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', of: ['group/a', 'user/7'] }] } })
  // @ts-expect-error no circle, `group/…`
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', of: 'salon-88' }] } })
  // @ts-expect-error everybody hears of an open record by its row, `['tasks', id]`
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', of: 'item/tasks/7' }] } })
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', days: ['2026-12-01', '2026-12-31'] }, 'users'] } })
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', of: 'group/a', days: [place, place] }] } })
  // @ts-expect-error the first day and the last one
  queryOptions({ ...read, meta: { live: [{ table: 'tasks', days: ['2026-12-01'] }] } })
  // @ts-expect-error through whose circle, or of which days
  queryOptions({ ...read, meta: { live: [{ table: 'tasks' }] } })
  // @ts-expect-error a table is a word
  queryOptions({ ...read, meta: { live: [7] } })
}
