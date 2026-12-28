/* THE PROJECT'S VUE-QUERY CLIENT: what to retry, what to do offline and after returning to the tab, and where
   to report failures. No toasts: the error text is built by `createFailureText` from `/errors`. No virtual
   modules: it is loaded in `bun test`. */

import {
  type DefaultOptions,
  MutationCache,
  type MutationMeta,
  onlineManager,
  type Query,
  QueryCache,
  QueryClient,
  type QueryKey,
} from '@tanstack/vue-query'
import { toValue } from 'vue'

import { isFields } from '../errors/fields.ts'
import { describeFailure, type FailureKind, isOutage } from '../errors/index.ts'
import { backoff, isTransient, RETRIES, type Verdict } from './retry.ts'
import { judgeOutages } from './trouble.ts'

export { type Read, type ReadState, readStateOf, type StatedRead, useAnswered } from './answered.ts'
export { type DirectRead, watchDirectRead } from '../errors/direct-reads.ts'
export { retryRead, shouldRetry } from './retry.ts'

const REPORT_EVERY_MS = 10 * 60_000

/**
 * Re-read after a write. A read started before the write will return stale data: when data already exists,
 * `invalidateQueries` replaces that read itself, but it would join a first read, so the first read is cancelled.
 */
export async function readAfterWrite(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.cancelQueries({ queryKey, predicate: (query) => query.state.data === undefined })
  await client.invalidateQueries({ queryKey })
}

export interface ReadFailureReport {
  kind: FailureKind
  queryKey: QueryKey
  /** Whether data was on screen: a banner over it or an empty screen. */
  hadData: boolean
  /* Strings, not the error itself: Sentry's network failure filter would drop an event with an `Error` «Failed to fetch». */
  errorName: string
  errorMessage: string
}

type QueryDefaults = NonNullable<DefaultOptions['queries']>
type MutationDefaults = NonNullable<DefaultOptions['mutations']>

export interface QueryClientSettings {
  /** There is no common correct value: `Infinity` where socket frames keep data fresh, 0 where they do not. */
  staleTime: number
  /** Whether to re-read on return to the tab: `true` - stale data, a number - data older than that many ms. Marked data - always. */
  refetchOnReturn: boolean | number
  /** Read retries on a drop and 502–504, pauses 1–2–4–8 s. `0` - the «Повторить» button decides. */
  retries?: number
  /** For your own API client: response status, `0` — no response, `undefined` — not a call failure, do not retry. */
  statusOf?: (error: unknown) => number | undefined
  /** Every 401 from reads and writes, immediately. */
  onUnauthorized?: (error: unknown) => void
  defaultOptions?: Omit<DefaultOptions, 'queries' | 'mutations'> & {
    queries?: Omit<QueryDefaults, 'retry' | 'networkMode' | 'staleTime' | 'refetchOnWindowFocus' | 'refetchOnReconnect'>
    mutations?: Omit<MutationDefaults, 'retry' | 'networkMode'>
  }
  /** A read got no response or failed in its own code: once per 10 minutes per query, silent without observers. */
  onReadFailure?: (report: ReadFailureReport) => void
  /** Every failed write. */
  onWriteFailure?: (error: unknown, meta: MutationMeta | undefined) => void
}

function verdictOf(error: unknown, statusOf: QueryClientSettings['statusOf']): Verdict {
  const failure = describeFailure(error)
  if (!statusOf) return failure
  const status = statusOf(error)
  if (status === 0) return { kind: 'network', offline: failure.offline }
  if (status === undefined) return { kind: 'bug', offline: failure.offline }
  const kind = status === 502 || status === 503 || status === 504 ? 'unavailable' : 'rejected'
  return { kind, status, offline: failure.offline }
}

function textsOf(error: unknown): Pick<ReadFailureReport, 'errorName' | 'errorMessage'> {
  const { name, message } = isFields(error) ? error : {}
  return {
    errorName: typeof name === 'string' ? name : typeof error,
    errorMessage: typeof message === 'string' ? message : String(error),
  }
}

/* AN EDIT CAUGHT A READ IN FLIGHT. When data already exists, the library restarts the read, but it leaves
   alone a first load, a read without a screen and any read with `cancelRefetch: false`. The response may have
   been built before the edit, yet it clears the "stale" mark: the screen would keep the old data until the
   next edit. So we mark such a response again. We do not abort: under frequent edits the first load would
   never finish. */
function rereadOutrun(client: QueryClient): void {
  const cache = client.getQueryCache()
  const outrun = new WeakMap<object, { read: Promise<unknown>; refetchType: 'active' | 'none' }>()

  const invalidate = client.invalidateQueries.bind(client)
  client.invalidateQueries = (filters, options) => {
    const given = toValue(filters)
    const isSilent = toValue(given?.refetchType) === 'none'
    for (const query of cache.findAll(given)) {
      const { promise: read } = query
      if (read === undefined) continue
      const known = outrun.get(query)
      const isAwaited = known?.read === read && known.refetchType === 'active'
      outrun.set(query, { read, refetchType: isSilent && !isAwaited ? 'none' : 'active' })
    }
    return invalidate(filters, options)
  }
  cache.config.onSuccess = (_data, query) => {
    const late = outrun.get(query)
    outrun.delete(query)
    /* The read was restarted after the edit: the response is fresh. */
    if (late === undefined || late.read !== query.promise) return
    void invalidate({ queryKey: query.queryKey, exact: true, refetchType: late.refetchType })
  }
}

export function createQueryClient({
  staleTime,
  refetchOnReturn,
  retries = RETRIES,
  statusOf,
  onUnauthorized,
  defaultOptions,
  onReadFailure,
  onWriteFailure,
}: QueryClientSettings): QueryClient {
  const reported = new Map<string, number>()

  const report = (error: unknown, { kind, status, offline }: Verdict, query: Query<unknown, unknown, unknown>) => {
    /* A response with a status has already been seen by the server; without a network there is nothing to report. */
    if (status !== undefined || offline || kind === 'aborted' || query.getObserversCount() === 0) return
    const now = Date.now()
    for (const [key, at] of reported) {
      if (now - at >= REPORT_EVERY_MS) reported.delete(key)
    }
    const key = `${query.queryHash}|${kind}`
    if (reported.has(key)) return
    reported.set(key, now)
    onReadFailure?.({ kind, queryKey: query.queryKey, hadData: query.state.data !== undefined, ...textsOf(error) })
  }

  const client = new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        const verdict = verdictOf(error, statusOf)
        /* The library assumes there is a network until it sees `offline`: a page opened without a network, or one
           that slept through the event, would not notice its return either, and the read would be left with the
           error. */
        if (verdict.offline) onlineManager.setOnline(false)
        if (verdict.status === 401) onUnauthorized?.(error)
        report(error, verdict, query)
      },
    }),
    mutationCache: new MutationCache({
      onError(error, _variables, _context, mutation) {
        if (verdictOf(error, statusOf).status === 401) onUnauthorized?.(error)
        onWriteFailure?.(error, mutation.meta)
      },
    }),
    defaultOptions: {
      ...defaultOptions,
      queries: {
        retryDelay: backoff,
        ...defaultOptions?.queries,
        staleTime,
        refetchOnWindowFocus:
          typeof refetchOnReturn === 'boolean'
            ? refetchOnReturn
            : ({ state }) =>
                state.isInvalidated || Date.now() - state.dataUpdatedAt > refetchOnReturn ? 'always' : false,
        /* The default `online` holds a write while there is no network and sends it on its own after the person
           has already left the page, and it leaves a read with neither a response nor an error. */
        networkMode: 'always',
        /* With `always` the library itself turns off refetching on network return, and a page that failed without a network would stay with
           the error. Placed after the project's settings: a `false` brought from there would restore that. */
        refetchOnReconnect: true,
        retry: (failureCount, error) => failureCount < retries && isTransient(verdictOf(error, statusOf)),
      },
      mutations: { ...defaultOptions?.mutations, networkMode: 'always', retry: 0 },
    },
  })
  rereadOutrun(client)
  judgeOutages(client, (error) => {
    const status = statusOf?.(error)
    return status ? status >= 500 : isOutage(error)
  })
  return client
}
