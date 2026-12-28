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
