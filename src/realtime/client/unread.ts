/* THE NUMBER IN THE TITLE. A tab out of sight has no connection and reads nothing, but its title is seen. So the tabs tell each other the
   number they know, and the newest one holds: of two answers the one that came later. */

import { computed, getCurrentScope, onScopeDispose, type Ref, shallowRef, watch } from 'vue'

import { currentAccess, userOf } from '../../access/client/store.ts'
import { isFields } from '../../errors/fields.ts'

/** What `useQuery` returns, or its like. */
export interface Unread {
  data: Readonly<Ref<number | undefined>>
  dataUpdatedAt: Readonly<Ref<number>>
}

/**
 * The number as the browser knows it, for the title of a tab nobody looks at. In a layout:
 *
 *     const unread = useUnread(useQuery({ ...noticeQuery, select: ({ unread }) => unread }))
 *     useHead({ titleTemplate: (title) => (unread.value ? `(${unread.value}) ${title}` : title) })
 */
export function useUnread({ data, dataUpdatedAt }: Unread): Readonly<Ref<number | undefined>> {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return data
  const { session } = currentAccess()
  const personOf = (): string | undefined => userOf(session.value)?.id
  const told = shallowRef({ count: 0, at: 0 })
  let channel: BroadcastChannel | undefined

  function hear({ data: said }: MessageEvent<unknown>): void {
    if (!isFields(said) || typeof said.count !== 'number' || typeof said.at !== 'number') return
    if (said.at > told.value.at) told.value = { count: said.count, at: said.at }
  }
  function open(): void {
    const person = personOf()
    if (channel || person === undefined) return
    channel = new BroadcastChannel(`nuxt-stack:unread:${person}`)
    channel.addEventListener('message', hear)
  }
  function close(): void {
    channel?.close()
    channel = undefined
  }
  open()

  /* Opened before the sign-in, or somebody else has signed in. */
  const stopPeople = watch(
    personOf,
    () => {
      close()
      told.value = { count: 0, at: 0 }
      open()
    },
    { flush: 'sync' },
  )
  const stop = watch(
    [data, dataUpdatedAt],
    ([count, at]) => {
      /* oxlint-disable-next-line unicorn/require-post-message-target-origin -- the channel is of this origin alone */
      if (count !== undefined && at > told.value.at) channel?.postMessage({ count, at })
    },
    { immediate: true },
  )
  /* A page in the cache of the browser that is spoken to is thrown out of it. */
  window.addEventListener('pagehide', close)
  window.addEventListener('pageshow', open)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stop()
      stopPeople()
      close()
      window.removeEventListener('pagehide', close)
      window.removeEventListener('pageshow', open)
    })
  }

  return computed(() => (told.value.at > dataUpdatedAt.value ? told.value.count : data.value))
}
