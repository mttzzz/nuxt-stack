/* ROWS OF AN INFINITE LIST over the `/lists` protocol: `{ data, nextCursor, totalItems?, extra? }`. No session and no socket:
   who is viewing, when to refresh and what to read with are up to the project.

   Only one first-page request (a load or a quiet refresh) is in flight: the first page is a batch of SQL, and two identical
   queries from one tab would occupy the database pool together. Rows are not cleared before the response and are replaced
   by it in one piece. */

import {
  computed,
  type ComputedRef,
  getCurrentScope,
  type MaybeRefOrGetter,
  onScopeDispose,
  type Ref,
  shallowRef,
  toValue,
  watch,
} from 'vue'

import { type Asking, watchDirectRead } from '../errors/direct-reads.ts'
import { describeFailure, type Failure } from '../errors/index.ts'
import { dropPage, readPage, writePage } from './cache.ts'
import { fetchRead, type ReadRequest, withDeadline } from './read.ts'

export interface ListPage<Row, Extra = unknown> {
  data: Row[]
  nextCursor: string | null
  /** Only on the first page. */
  totalItems?: number
  /** Only on the first page. */
  extra?: Extra
}

/** `idle`: not requested yet; `pending`: the first page is on its way; `error`: see `failure`. */
export type RowsStatus = 'idle' | 'pending' | 'fetching-more' | 'success' | 'error'

export interface InfiniteRowsOptions<Row, Extra> {
  url: MaybeRefOrGetter<string>
  /** The query without the cursor: sorting, search, filters. Read reactively: when it changes, the list is re-read. */
  query?: () => Record<string, unknown>
  request?: ReadRequest<ListPage<Row, Extra>>
  /** What rows are identified by on load-more and quiet refresh. Defaults to `row.id`. */
  rowKey?: (row: Row) => unknown
  /** Whose first-page cache: user and account id. `undefined`: the cache is neither read nor written. */
  cacheKey?: () => string | undefined
  /**
   * The strip (`/query/notice`) stays silent about this list, and what draws it names every failure, an outage too. For a list in a modal or
   * a panel, or on a page without the strip.
   */
  ownFailure?: boolean
}

export interface InfiniteRows<Row, Extra = unknown> {
  rows: Readonly<Ref<Row[]>>
  totalItems: Readonly<Ref<number | undefined>>
  extra: Readonly<Ref<Extra | undefined>>
  status: Readonly<Ref<RowsStatus>>
  /** What happened, while `status === 'error'`. */
  failure: Readonly<Ref<Failure | undefined>>
  /** The screen shows the response of the previous query or of the cache, even if empty, while the new one is in flight. */
  stale: ComputedRef<boolean>
  hasMore: ComputedRef<boolean>
  isEmpty: ComputedRef<boolean>
  /** The user is at the top of the list: a quiet refresh replaces rows immediately. Set by `useListScroll`. */
  nearTop: Ref<boolean>
  /** Increments when the list should return to the start. `useListScroll` listens to it. */
  scrollTopSeq: Readonly<Ref<number>>
  /** How many new rows are waiting while the user is deep in the list. */
  pendingHeadCount: ComputedRef<number>
  /** Re-read the first page; the first call starts the list. */
  refresh: () => Promise<void>
  /** Next page. After a failure it stays silent until `retry()`. */
  loadMore: () => Promise<void>
  retry: () => Promise<void>
  /** Quietly refresh the head on an event: no indicator, no rows shifting under the user's hands. In a hidden tab — on return to it. */
  refreshHead: () => Promise<void>
  /** Show the held-back new rows and return to the top. */
  applyPendingHead: () => Promise<void>
  /**
   * Postpone `refreshHead` for this long: the echo of one's own edit and its batch. `drop` — discard instead of postponing: someone else's
   * edit that arrives within this window will go unnoticed until the next event.
   */
  suspendInvalidation: (ms: number, options?: { drop?: boolean }) => void
  updateRow: (predicate: (row: Row) => boolean, updater: Partial<Row> | ((row: Row) => Row)) => void
  removeRow: (predicate: (row: Row) => boolean) => void
  addRow: (row: Row, position?: 'start' | 'end') => void
}

/* This much silence after one's own edit covers the event it causes, with a margin for coalescing frames. */
const OWN_ECHO_MS = 700
/* How much longer to wait for the response to an already replaced query: a fast one frees the slot itself, and there will be no second
   SQL batch running alongside, while a hung one would hold up the new one for its whole deadline. */
const REPLACED_GRACE_MS = 3000

interface Request {
  url: string
  query: Record<string, unknown>
  /* The cache key is taken at send time: while the response is on its way, another user may log in from a neighboring tab. */
  key: string | undefined
}

function isListPage<Row, Extra>(body: unknown): body is ListPage<Row, Extra> {
  return typeof body === 'object' && body !== null && 'data' in body && Array.isArray(body.data)
}

function idOf(row: unknown): unknown {
  return typeof row === 'object' && row !== null && 'id' in row ? row.id : row
}

const isHidden = () => globalThis.document?.visibilityState === 'hidden'

export function useInfiniteRows<Row, Extra = unknown>(
  options: InfiniteRowsOptions<Row, Extra>,
): InfiniteRows<Row, Extra> {
  const { rowKey = idOf, cacheKey, ownFailure = false } = options

  const rows = shallowRef<Row[]>([])
  const totalItems = shallowRef<number>()
  const extra = shallowRef<Extra>()
  const nextCursor = shallowRef<string | null>(null)
  const status = shallowRef<RowsStatus>('idle')
  const failure = shallowRef<Failure>()
  const pending = shallowRef<Row[]>([])
  /* The last failure while it has no answer yet: the shared banner reports it. Separate from `failure`:
     that one is cleared as soon as a new attempt starts, and the banner would flicker.
     `staleSince` — the rows on the screen are intact but old. */
  const unanswered = shallowRef<{ error: unknown; staleSince?: number }>()
  /* The request under way. `isQuiet` — the rows on the screen are whole meanwhile, and only a refusal is worth a word. */
  const asking = shallowRef<Asking & { isQuiet: boolean }>()
  /* Grows with every next page asked for: a request that was cut has no say any more. */
  let turns = 0
  let loadedAt = 0
  const nearTop = shallowRef(true)
  const scrollTopSeq = shallowRef(0)

  /* The query of the response on the screen: the next page continues it, not what has just been selected. `undefined` — no response. */
  const shown = shallowRef<Request>()
  /* Grows with every load: a response to a previous query goes nowhere. */
  let epoch = 0
  /* Grows when the list starts over from the head. The cursor cannot tell this: with `offset` the new list has the same one. */
  let restarts = 0
  let wantsLoad = false
  let wantsHead: { toTop: boolean } | undefined
  let jumpOnSwap = false
  let failedMore = false
  let suspendedUntil = 0
  let droppedUntil = 0
  let deferred: ReturnType<typeof setTimeout> | undefined
  /* An event arrived in a hidden tab and has not been read yet. */
  let missed = false
  /* Counter of one's own edits: a first-page response to a request sent before an edit is older than what is on the screen. */
  let edits = 0
  let busy = false
  const waiting: (() => void)[] = []
  const flights = new Set<AbortController>()
  /* Those of them waiting for a retry: they do not occupy the database, but they do hold the first-page slot. */
  const paused = new Set<AbortController>()

  const current = () => ({ url: toValue(options.url), query: options.query?.() ?? {} })

  function cacheEntry({ url, query }: Omit<Request, 'key'>): string | undefined {
    /* On the server the module is shared by all requests: someone else's list would leak. */
    if (import.meta.server) return undefined
    const scope = cacheKey?.()
    return scope === undefined ? undefined : JSON.stringify([scope, url, query])
  }

  function selection(): Request {
    const chosen = current()
    return { ...chosen, key: cacheEntry(chosen) }
  }

  function remember(request: Request, page: ListPage<Row, Extra>): void {
    /* A different key when the response arrives — another user logged in or this one logged out:
       whose rows these are is unknown. */
    if (request.key !== undefined && request.key === cacheEntry(request)) writePage(request.key, page)
  }

  function patchCache(patch: (page: ListPage<Row, Extra>) => ListPage<Row, Extra>): void {
    const key = shown.value?.key
    const page = key === undefined ? undefined : readPage<Row, Extra>(key)
    if (key !== undefined && page !== undefined) writePage(key, patch(page))
  }

  function send(
    { url, query }: Request,
    cursor: string | null,
    { isQuiet = false }: { isQuiet?: boolean } = {},
  ): Promise<ListPage<Row, Extra>> {
    const controller = new AbortController()
    const mine = epoch
    flights.add(controller)
    const since = Date.now()
    let asked: typeof asking.value = { since, isQuiet }
    asking.value = asked
    const read =
      options.request ??
      fetchRead<ListPage<Row, Extra>>(isListPage, (sleeping, error) => {
        if (sleeping && asking.value === asked) {
          asked = { since, isQuiet, error }
          asking.value = asked
        }
        if (!sleeping) paused.delete(controller)
        else if (mine === epoch) paused.add(controller)
        else {
          /* The query has already been replaced: no point in retrying the previous one. */
          controller.abort()
        }
      })
    return (
      withDeadline(controller, (signal) => read(url, { query: cursor === null ? query : { ...query, cursor }, signal }))
        /* An endpoint outside `/lists` may send no cursor at all: that is the end of the list, not endless reloading of the first page. */
        .then((page) => ({ ...page, nextCursor: page.nextCursor || null }))
        .finally(() => {
          flights.delete(controller)
          paused.delete(controller)
          if (asking.value === asked) asking.value = undefined
        })
    )
  }

  function swap(request: Request, page: ListPage<Row, Extra>): void {
    loadedAt = Date.now()
    unanswered.value = undefined
    restarts += 1
    shown.value = request
    rows.value = page.data
    nextCursor.value = page.nextCursor
    totalItems.value = page.totalItems
    extra.value = page.extra
    pending.value = []
  }

  function jumpToTop(): void {
    nearTop.value = true
    scrollTopSeq.value += 1
  }

  async function runLoad(): Promise<void> {
    const mine = epoch
    const written = edits
    /* Everything asked for before the start will be brought by this load anyway. */
    if (wantsHead?.toTop) jumpOnSwap = true
    wantsHead = undefined
    const request = selection()
    try {
      const page = await send(request, null)
      if (mine !== epoch) return
      if (written !== edits) {
        wantsLoad = true
        return
      }
      swap(request, page)
      status.value = 'success'
      remember(request, page)
      if (jumpOnSwap) {
        jumpOnSwap = false
        jumpToTop()
      }
    } catch (error) {
      if (mine !== epoch) return
      /* Rows of the previous selection must not pass themselves off as the answer to the new one. */
      shown.value = undefined
      rows.value = []
      nextCursor.value = null
      totalItems.value = undefined
      extra.value = undefined
      pending.value = []
      jumpOnSwap = false
      unanswered.value = { error }
      /* The server has just refused: what was postponed during the load will be re-read by «Повторить» or the next event. */
      wantsHead = undefined
      failure.value = describeFailure(error)
      failedMore = false
      status.value = 'error'
      if (request.key !== undefined) dropPage(request.key)
    }
  }

  async function runHead(toTop: boolean): Promise<void> {
    const mine = epoch
    const written = edits
    const request = selection()
    try {
      const page = await send(request, null, { isQuiet: shown.value !== undefined })
      if (mine !== epoch) return
      if (written !== edits) {
        wantsHead = { toTop: toTop || wantsHead?.toTop === true }
        return
      }
      /* Near the top the list starts over from the head, and the next pages follow from its cursor: the head alone
         does not tell which rows of the previous one were pushed down and which were deleted, and the row at the
         seam would be lost for good. */
      if (toTop || nearTop.value || shown.value === undefined) {
        swap(request, page)
        if (status.value === 'error') {
          status.value = 'success'
          failure.value = undefined
        }
        if (toTop) jumpToTop()
      } else {
        const fresh = new Map(page.data.map((row) => [rowKey(row), row]))
        const known = new Set<unknown>()
        rows.value = rows.value.map((row) => {
          const key = rowKey(row)
          known.add(key)
          return fresh.get(key) ?? row
        })
        loadedAt = Date.now()
        /* The next page failed to arrive — a fresh head does not change that. */
        if (status.value !== 'error') unanswered.value = undefined
        pending.value = page.data.filter((row) => !known.has(rowKey(row)))
        totalItems.value = page.totalItems
        extra.value = page.extra
      }
      remember(request, page)
    } catch (error) {
      /* The rows stay, but the event is already counted and will not come a second time: the bar will make up for it. */
      /* Asked again meanwhile: that answer decides. */
      if (mine !== epoch || shown.value === undefined || wantsHead !== undefined) return
      unanswered.value = { error, staleSince: loadedAt }
    }
  }

  async function drain(): Promise<void> {
    busy = true
    try {
      while (wantsLoad || wantsHead !== undefined) {
        /* The request going out now will also bring what a refresh was postponed or skipped for. */
        clearTimeout(deferred)
        missed = false
        if (wantsLoad) {
          wantsLoad = false
          // oxlint-disable-next-line no-await-in-loop -- that is the point: the first page is in flight alone
          await runLoad()
        } else {
          const toTop = wantsHead?.toTop === true
          wantsHead = undefined
          // oxlint-disable-next-line no-await-in-loop -- same
          await runHead(toTop)
        }
      }
    } finally {
      busy = false
      for (const resolve of waiting.splice(0)) resolve()
    }
  }

  /* The promise resolves when the first-page queue is empty. */
  function queue(): Promise<void> {
    const done = new Promise<void>((resolve) => waiting.push(resolve))
    if (!busy) void drain()
    return done
  }

  function refresh(): Promise<void> {
    epoch += 1
    for (const flight of paused) flight.abort()
    const replaced = [...flights]
    if (replaced.length > 0) {
      setTimeout(() => {
        for (const flight of replaced) if (flights.has(flight)) flight.abort()
      }, REPLACED_GRACE_MS)
    }
    wantsLoad = true
    status.value = 'pending'
    failure.value = undefined
    return queue()
  }

  async function loadMore(): Promise<void> {
    const cursor = nextCursor.value
    const request = shown.value
    if (status.value !== 'success' || cursor === null || request === undefined) return
    const mine = epoch
    const list = restarts
    turns += 1
    const turn = turns
    status.value = 'fetching-more'
    try {
      const page = await send(request, cursor)
      if (mine !== epoch || turn !== turns) return
      /* The list has started over from the head: this page is not its continuation. */
      if (list === restarts) {
        const seen = new Set(rows.value.map((row) => rowKey(row)))
        rows.value = [...rows.value, ...page.data.filter((row) => !seen.has(rowKey(row)))]
        nextCursor.value = page.nextCursor
      }
      status.value = 'success'
      if (unanswered.value?.staleSince === undefined) unanswered.value = undefined
    } catch (error) {
      if (mine !== epoch || turn !== turns) return
      if (list !== restarts) {
        status.value = 'success'
        return
      }
      failure.value = describeFailure(error)
      unanswered.value = { error }
      failedMore = true
      status.value = 'error'
    }
  }

  function retry(): Promise<void> {
    if (status.value !== 'error') return Promise.resolve()
    if (!failedMore) return refresh()
    status.value = 'success'
    failure.value = undefined
    return loadMore()
  }

  function head(toTop: boolean): Promise<void> {
    if (status.value === 'idle') return Promise.resolve()
    wantsHead = { toTop: toTop || wantsHead?.toTop === true }
    return queue()
  }

  function readHead(): Promise<void> {
    /* Nobody sees a hidden tab, while events keep coming all day: we read once, when the user returns to it. */
    if (isHidden()) {
      missed = true
      return Promise.resolve()
    }
    const wait = suspendedUntil - Date.now()
    if (wait <= 0) return head(false)
    /* The echo of our own edit is indistinguishable from someone else's: the event is not discarded but
       waits for the window to end. */
    clearTimeout(deferred)
    deferred = setTimeout(() => void readHead(), wait)
    return Promise.resolve()
  }

  /* What was postponed until the quiet window ends and what was skipped in a hidden tab is read bypassing this
     check: nobody discarded those. */
  const refreshHead = (): Promise<void> => (Date.now() < droppedUntil ? Promise.resolve() : readHead())

  function updateRow(predicate: (row: Row) => boolean, updater: Partial<Row> | ((row: Row) => Row)): void {
    edits += 1
    const update = typeof updater === 'function' ? updater : (row: Row) => ({ ...row, ...updater })
    let changed = false
    const patch = (list: Row[]) =>
      list.map((row) => {
        if (!predicate(row)) return row
        changed = true
        return update(row)
      })
    const next = patch(rows.value)
    pending.value = patch(pending.value)
    if (!changed) return
    rows.value = next
    patchCache((page) => ({ ...page, data: patch(page.data) }))
    suspendedUntil = Math.max(suspendedUntil, Date.now() + OWN_ECHO_MS)
  }

  function removeRow(predicate: (row: Row) => boolean): void {
    edits += 1
    const kept = rows.value.filter((row) => !predicate(row))
    const removed = rows.value.length - kept.length
    pending.value = pending.value.filter((row) => !predicate(row))
    if (removed === 0) return
    rows.value = kept
    if (totalItems.value !== undefined) totalItems.value -= removed
    patchCache((page) => ({ ...page, data: page.data.filter((row) => !predicate(row)), totalItems: totalItems.value }))
  }

  function addRow(row: Row, position: 'start' | 'end' = 'start'): void {
    edits += 1
    const key = rowKey(row)
    /* A quiet refresh could have brought this row before the response to the write. */
    if (rows.value.some((other) => rowKey(other) === key)) {
      updateRow(
        (other) => rowKey(other) === key,
        () => row,
      )
      return
    }
    const place = (list: Row[]) => (position === 'start' ? [row, ...list] : [...list, row])
    rows.value = place(rows.value)
    if (totalItems.value !== undefined) totalItems.value += 1
    patchCache((page) => ({
      ...page,
      /* The end of the list falls into the first page only if there are no other pages. */
      data: position === 'start' || page.nextCursor === null ? place(page.data) : page.data,
      totalItems: totalItems.value,
    }))
  }

  const request = selection()
  const cached = request.key === undefined ? undefined : readPage<Row, Extra>(request.key)
  /* `status` stays `idle`: the first `refresh()` will bring a fresh page. */
  if (cached !== undefined) swap(request, cached)

  watch(
    () => JSON.stringify(current()),
    () => {
      if (status.value === 'idle') return
      jumpOnSwap = true
      void refresh()
    },
  )

  /* The user returned to the top on their own: we show what was postponed, as it would have been shown
     immediately near the top. A first-page request already in flight will do this without a second one. */
  watch(nearTop, (isTop) => {
    if (isTop && pending.value.length > 0 && !busy) void readHead()
  })

  function onVisible(): void {
    if (missed && !isHidden()) void readHead()
  }
  /* On the server the component scope is not closed: a listener would pile up with every request. */
  watchDirectRead({
    error: () => (ownFailure ? undefined : unanswered.value?.error),
    hasData: () => shown.value !== undefined,
    staleSince() {
      if (unanswered.value !== undefined) return unanswered.value.staleSince
      return asking.value?.isQuiet ? loadedAt : undefined
    },
    asking() {
      if (ownFailure || (asking.value?.isQuiet && asking.value.error === undefined)) return undefined
      return asking.value
    },
    retry(isAsked) {
      if (status.value === 'error') return retry()
      /* Without a person's word the request under way is left alone: it has its own deadline. */
      if (status.value === 'pending') return isAsked ? refresh() : queue()
      if (isAsked) for (const flight of paused) flight.abort()
      if (status.value !== 'fetching-more') return isAsked ? head(false) : readHead()
      if (!isAsked) return Promise.resolve()
      turns += 1
      for (const flight of flights) flight.abort()
      status.value = 'success'
      return loadMore()
    },
  })
  if (!import.meta.server) globalThis.document?.addEventListener('visibilitychange', onVisible)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      globalThis.document?.removeEventListener('visibilitychange', onVisible)
      clearTimeout(deferred)
      wantsLoad = false
      wantsHead = undefined
      epoch += 1
      for (const flight of flights) flight.abort()
    })
  }

  return {
    rows,
    totalItems,
    extra,
    status,
    failure,
    stale: computed(() => status.value === 'pending' && shown.value !== undefined),
    hasMore: computed(() => nextCursor.value !== null),
    isEmpty: computed(() => status.value === 'success' && rows.value.length === 0),
    nearTop,
    scrollTopSeq,
    pendingHeadCount: computed(() => pending.value.length),
    refresh,
    loadMore,
    retry,
    refreshHead,
    applyPendingHead: () => head(true),
    suspendInvalidation: (ms, { drop = false } = {}) => {
      const until = Date.now() + ms
      if (drop) droppedUntil = Math.max(droppedUntil, until)
      else suspendedUntil = Math.max(suspendedUntil, until)
    },
    updateRow,
    removeRow,
    addRow,
  }
}
