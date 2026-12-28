import { type MaybeRefOrGetter, readonly, type Ref, shallowRef, toValue, watch } from 'vue'

/** What `useQuery` returns, as far as it is needed here. */
export interface Read {
  isLoading: MaybeRefOrGetter<boolean>
  failureCount: MaybeRefOrGetter<number>
}

/**
 * `true` once every read has had its first answer, a failure among them, and for good from then on. For a page that is laid out by what several
 * reads bring: by `isPending` it would be taken away, with what is being typed on it, because a read without data is `pending` again at each
 * new attempt, every half a minute of an outage. A read that is switched off is not waited for.
 */
export function useAnswered(...reads: readonly Read[]): Readonly<Ref<boolean>> {
  const isAnswered = shallowRef(false)
  const stop = watch(
    () => reads.every(({ isLoading, failureCount }) => !toValue(isLoading) || toValue(failureCount) > 0),
    (isEvery) => {
      if (!isEvery) return
      isAnswered.value = true
      /* The first call is made before `stop` is there. */
      queueMicrotask(() => stop())
    },
    { immediate: true },
  )
  return readonly(isAnswered)
}

/** What `useQuery` returns, as far as `readStateOf` needs it. */
export interface StatedRead {
  data: MaybeRefOrGetter<unknown>
  error: MaybeRefOrGetter<unknown>
  refetch: () => unknown
}

export interface ReadState {
  isLoading?: boolean
  failure?: { text: string; retry: () => unknown }
}

/**
 * What a place without its data says: that they are on their way, or what went wrong. One of the two always holds until the data are there, so
 * the place never falls silent: between the attempts of a read there is neither an error nor `failureCount === 0`, and a section of `/profile`
 * that says nothing is taken away, closed under the person's eyes. `text` that answers `undefined` leaves the failure to somebody else
 * (the strip of `/query/notice`), and the place goes on waiting. No `failureText` in it for an outage: the strip would take the failure for
 * told, and it is the strip that reads again when the server is back. Call it in a `computed` or a template.
 */
export function readStateOf(
  { data, error, refetch }: StatedRead,
  text: string | ((error: unknown) => string | undefined),
): ReadState {
  if (toValue(data) !== undefined) return {}
  const reason = toValue(error)
  const words = reason === null || typeof text === 'string' ? text : text(reason)
  return reason === null || typeof words !== 'string'
    ? { isLoading: true }
    : { failure: { text: words, retry: () => refetch() } }
}
