import { provideAccess, type SessionStore, watchSession } from '@mttzzz/nuxt-stack/access/client'
import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import {
  joinStream,
  type Position,
  provideRealtime,
  type RealtimeState,
  reviveRealtime,
  seedRealtime,
  realtimeSteps,
  useRealtimeClient,
  useRealtimeState,
} from '@mttzzz/nuxt-stack/realtime/client'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { shallowRef, watch } from 'vue'

import type { Topics } from '../../shared/topics'

/* What the test sees and does in the page. */
const probe = {
  applied: [] as number[],
  rang: [] as number[],
  states: [] as string[],
  /** Whether `off` was still said of a page that starts, at each change. */
  starts: [] as boolean[],
  notices: [] as string[],
  keys: 0,
  phase: () => realtimeSteps().at(-1)?.phase,
  steps: realtimeSteps,
  state: () => useRealtimeState().value,
  /** One of the messages the handler of the project cannot stand. */
  poison: 0,
  revive: reviveRealtime,
  follow: (id: string, isWhole?: boolean) => follow(id, isWhole),
  turns: {} as Record<string, { shown: number; frames: number; events: string[]; leave: () => void }>,
  readSession: () => session.value.refetch(),
  rights: () => (session.value.data as { user?: { permissions: string[] } } | null)?.user?.permissions,
  client: useRealtimeClient(),
  mutate: undefined as undefined | ((ms: number) => Promise<unknown>),
  queries: undefined as unknown,
}
Object.assign(globalThis, { probe })

/* What a portal does with an answer: shows its snapshot, joins the stream from there, and does it again when the history does not reach back. */
async function follow(id: string, isWhole = false): Promise<void> {
  const own = (probe.turns[id] ??= { shown: 0, frames: 0, events: [], leave: () => {} })
  const start = { n: 0, position: { offset: 0, epoch: '' } }
  const { n, position } = isWhole ? start : await $fetch<{ n: number; position: Position }>(`/api/turn/${id}`)
  own.shown = n
  own.events.push(`snapshot ${n > 0 ? 'of a part' : 'empty'}`)
  own.leave = joinStream<{ n: number }>(id, {
    since: position,
    getToken: async () => (await $fetch<{ token?: string }>(`/api/turn/${id}/pass`)).token,
    joined({ recovered }) {
      own.events.push(recovered ? 'joined' : 'lost')
      if (!recovered) void follow(id)
    },
    frame({ n: next }) {
      if (next !== own.shown + 1) own.events.push(`${String(next)} after ${String(own.shown)}`)
      own.shown = next
      own.frames += 1
    },
    left: (why) => own.events.push(why),
  })
}

const session = shallowRef<SessionStore>({
  data: null,
  error: null,
  isPending: true,
  isRefetching: false,
  async refetch(options) {
    const query = options?.query
    const data = await $fetch('/api/auth/get-session', { query }).catch(() => undefined)
    if (data !== undefined) session.value = { ...session.value, data, isPending: false }
  },
})

export default defineNuxtPlugin((nuxtApp) => {
  provideAccess({ session, abilities: {} })
  watchSession({ unavailable: (kind) => probe.notices.push(kind), ended: () => {} })
  /* The rules of a project that trusts nothing: whatever is not proven fresh is read at every occasion. */
  const queryClient = createQueryClient({ staleTime: 0, refetchOnReturn: true, retries: 0 })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
  probe.queries = queryClient
  probe.mutate = (ms) =>
    queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: () => new Promise((resolve) => setTimeout(resolve, ms)), onMutate: () => 1 })
      .execute(undefined)

  provideRealtime<Topics>(
    {
      notice: {
        apply(client, { id, unread }) {
          if (id === probe.poison) throw new Error('poison')
          probe.applied.push(id)
          if (unread !== undefined) client.setQueryData(['notices'], { version: unread })
        },
        ring: ({ id }) => probe.rang.push(id),
      },
      bell: { ring: ({ id }) => probe.rang.push(id) },
    },
    {
      url: new URLSearchParams(location.search).get('at') ?? undefined,
      headers: () => ({ 'x-app-key': `key-${String((probe.keys += 1))}` }),
    },
  )
  const state = useRealtimeState()
  function noteState({ is, isStarting = false }: RealtimeState): void {
    if (probe.states.at(-1) !== is) probe.states.push(is)
    if (probe.starts.at(-1) !== isStarting) probe.starts.push(isStarting)
  }
  watch(state, noteState, { immediate: true, flush: 'sync' })

  if (location.search.includes('seeded')) {
    void $fetch('/api/positions').then((positions) => {
      seedRealtime(positions)
    })
  }
  void session.value.refetch()
})
