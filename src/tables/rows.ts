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
import type { Live } from '../realtime/types.ts'
import { dropPage, readPage, writePage } from './cache.ts'
import { type ListFailure, type LiveList, sends } from './live-lists.ts'
import { offerList } from './offer-list.ts'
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
  /**
   * With `stack.realtime`: the tables the endpoint reads, in the words of `meta.live`, or a sentence why the list is not live. A changed row
   * reads the loaded ones anew, as `refreshHead` does. A getter when `days` follow a filter.
   */
  live?: MaybeRefOrGetter<Live>
  /** With `live`: a change is read not more often than once in so many seconds. */
  every?: number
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
  /** Tells of rows that left the list: `removeRow`, or a quiet refresh that passed one over. The table drops them from its selection.
   *  Returns how to stop. */
  onRemoved: (listener: (isGone: (row: Row) => boolean) => void) => () => void
  /** Next page. After a failure it stays silent until `retry()`. */
  loadMore: () => Promise<void>
  retry: () => Promise<void>
  /** Quietly refresh the head on an event: no indicator, no rows shifting under the user's hands. In a hidden tab — on return to it. */
  refreshHead: () => Promise<void>
  /** Show the held-back new rows and return to the top. */
  applyPendingHead: () => Promise<void>
  /**
   * Postpone `refreshHead` for this long: the echo of one's own edit and its batch. `drop` — discard instead of postponing: someone else's
   * edit that arrives within this window will go unnoticed until the next event. What `live` hears of is never dropped.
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

/* One portion of the server (its cap on `limit`), and the depth past which the rest is let go and read again by scrolling. */
const PORTION = 200
const DEPTH = 1000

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
  /* Rows of the server's order the list holds, and the rows of one ordinary page: a quiet refresh reads the former anew. */
  let depth = 0
  let pageSize = 0
  let portion = PORTION
  const removals = new Set<(isGone: (row: Row) => boolean) => void>()
  let busy = false
  /* Grows with every first-page turn, and what the last one has failed with. */
  let turnsOfHead = 0
  let unread: { error: unknown } | undefined
  let isAnswered = false
  let hasLeft = false
  const waiting: (() => void)[] = []
  const flights = new Set<AbortController>()
  /* Those of them waiting for a retry: they do not occupy the database, but they do hold the first-page slot. */
  const paused = new Set<AbortController>()

  const live: LiveList = {
    url: () => toValue(options.url),
    live: () => toValue(options.live),
    every: options.every,
    read: readLive,
    underWay: () => (busy ? drained() : undefined),
    isAnswered: () => (turnsOfHead > 0 ? isAnswered : undefined),
    failure: failureOfHead,
  }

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
    { isQuiet = false, isAsked = false, limit }: { isQuiet?: boolean; isAsked?: boolean; limit?: number } = {},
  ): Promise<ListPage<Row, Extra>> {
    const params = { ...query, ...(cursor !== null && { cursor }), ...(limit !== undefined && { limit }) }
    const controller = new AbortController()
    const mine = epoch
    flights.add(controller)
    const since = Date.now()
    let asked: typeof asking.value = { since, isQuiet }
    asking.value = asked
    const isNextPage = cursor !== null && !isQuiet
    const tell = (): void => {
      if (!isNextPage) sends.tell?.(live, isAsked)
    }
    if (options.request) tell()
    const read =
      options.request ??
      fetchRead<ListPage<Row, Extra>>(isListPage, (sleeping, error) => {
        if (sleeping && asking.value === asked) {
          asked = { since, isQuiet, error }
          asking.value = asked
        }
        if (!sleeping) {
          paused.delete(controller)
          tell()
        } else if (mine === epoch) paused.add(controller)
        else {
          /* The query has already been replaced: no point in retrying the previous one. */
          controller.abort()
        }
      })
    return (
      withDeadline(controller, (signal) => read(url, { query: params, signal }))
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
    depth = page.data.length
    nextCursor.value = page.nextCursor
    totalItems.value = page.totalItems
    extra.value = page.extra
    pending.value = []
  }

  /* Above the last row the list knows, an unknown one is new; below it the list simply goes on. */
  function newcomers(data: Row[]): Row[] {
    const known = new Set(rows.value.map((row) => rowKey(row)))
    const last = data.findLastIndex((row) => known.has(rowKey(row)))
    return data.slice(0, last === -1 ? data.length : last).filter((row) => !known.has(rowKey(row)))
  }

  /* An endpoint of the project may take less in one request than `/lists` does, and refuses more: then the portions are its ordinary pages. */
  async function sendPortion(request: Request, cursor: string | null, wanted: number): Promise<ListPage<Row, Extra>> {
    const limit = portion > pageSize ? Math.min(portion, wanted) : undefined
    try {
      return await send(request, cursor, { isQuiet: true, limit })
    } catch (error) {
      if (limit === undefined || ![400, 422].includes(describeFailure(error).status ?? 0)) throw error
      portion = 0
      return send(request, cursor, { isQuiet: true })
    }
  }

  /** The loaded rows anew, in portions by the cursor: a changed or deleted one must not stay on the screen as it was. */
  async function readLoaded(request: Request): Promise<ListPage<Row, Extra>> {
    const mine = epoch
    /* `loadMore` may add rows while the portions go: what is wanted is asked for again each time. */
    const wanted = () => Math.min(DEPTH, Math.max(depth, rows.value.length))
    const first = await (pageSize > 0 && wanted() > pageSize
      ? sendPortion(request, null, wanted())
      : send(request, null, { isQuiet: true }))
    let { data, nextCursor: cursor } = first
    while (cursor !== null && data.length < DEPTH) {
      /* The selection changed: nobody waits for this answer any more. */
      if (mine !== epoch) break
      /* At the top nobody looks below. Deeper, the rows that new ones pushed down are read too. */
      const above = nearTop.value ? 0 : newcomers(data).length
      const short = wanted() - (data.length - above)
      if (short <= 0) break
      // oxlint-disable-next-line no-await-in-loop -- the cursor of a portion comes with the one before
      const next = await sendPortion(request, cursor, Math.min(DEPTH - data.length, Math.max(short, above)))
      const seen = new Set(data.map((row) => rowKey(row)))
      data = data.concat(next.data.filter((row) => !seen.has(rowKey(row))))
      cursor = next.nextCursor
    }
    return { ...first, data, nextCursor: cursor }
  }

  function reportRemoved(isGone: (row: Row) => boolean): void {
    for (const listener of removals) listener(isGone)
  }

  /* A row the answer passed over is deleted or has left the list. Past the last row it knows the answer says nothing, unless it goes on. */
  function reportPassed({ data, nextCursor: cursor }: ListPage<Row, Extra>): void {
    if (removals.size === 0) return
    const found = new Set(data.map((row) => rowKey(row)))
    const old = rows.value
    const last = old.findLastIndex((row) => found.has(rowKey(row)))
    const isToEnd =
      cursor === null || (last !== -1 && data.length < DEPTH && rowKey(data.at(-1)!) !== rowKey(old[last]!))
    const passed = (isToEnd ? old : old.slice(0, last + 1)).map((row) => rowKey(row)).filter((key) => !found.has(key))
    if (passed.length === 0) return
    const gone = new Set(passed)
    reportRemoved((row) => gone.has(rowKey(row)))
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
      const page = await send(request, null, { isAsked: true })
      if (mine !== epoch) return
      if (written !== edits) {
        wantsLoad = true
        return
      }
      swap(request, page)
      pageSize = page.data.length
      status.value = 'success'
      remember(request, page)
      if (jumpOnSwap) {
        jumpOnSwap = false
        jumpToTop()
      }
    } catch (error) {
      if (mine !== epoch) return
      unread = { error }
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

  /* Rows keep their places, those the answer passed over go, what it adds below continues the list, and new ones wait under the button. */
  function keepPlaces(request: Request, page: ListPage<Row, Extra>, above: Row[]): void {
    const fresh = new Map(page.data.map((row) => [rowKey(row), row]))
    const known = new Set(rows.value.map((row) => rowKey(row)))
    const isNew = new Set(above.map((row) => rowKey(row)))
    rows.value = [
      ...rows.value.flatMap((row) => fresh.get(rowKey(row)) ?? []),
      ...page.data.filter((row) => !known.has(rowKey(row)) && !isNew.has(rowKey(row))),
    ]
    depth = rows.value.length
    /* The cursor is new: a next page still on its way does not continue these rows. */
    restarts += 1
    shown.value = request
    nextCursor.value = page.nextCursor
    loadedAt = Date.now()
    /* A next page that did not come is still missing after a fresh answer. */
    if (status.value !== 'error') unanswered.value = undefined
    pending.value = above
    totalItems.value = page.totalItems
    extra.value = page.extra
  }

  async function runHead(toTop: boolean): Promise<void> {
    const mine = epoch
    const written = edits
    const request = selection()
    /* At the button the list starts over, and an empty one holds nothing; otherwise the loaded rows are read anew. */
    const isOver = toTop || shown.value === undefined || rows.value.length === 0
    try {
      const page = isOver
        ? await send(request, null, { isQuiet: shown.value !== undefined, isAsked: toTop })
        : await readLoaded(request)
      if (mine !== epoch) return
      if (written !== edits) {
        wantsHead = { toTop: toTop || wantsHead?.toTop === true }
        return
      }
      reportPassed(page)
      const above = isOver || nearTop.value ? [] : newcomers(page.data)
      /* At the top, or when the answer knows none of the rows, it is the list. */
      if (isOver || nearTop.value || above.length === page.data.length) {
        swap(request, page)
        if (isOver) pageSize = page.data.length
        if (status.value === 'error') {
          status.value = 'success'
          failure.value = undefined
        }
        if (toTop) jumpToTop()
      } else {
        keepPlaces(request, page, above)
      }
      /* Cached rows stay on the screen until the first answer only, and their cursor is never followed: a page of them is enough. */
      const isLong = pageSize > 0 && page.data.length > pageSize
      remember(
        request,
        isLong ? { ...page, data: page.data.slice(0, pageSize), nextCursor: page.nextCursor ?? '' } : page,
      )
    } catch (error) {
      if (mine === epoch) unread = { error }
      /* The rows stay, but the event is already counted and will not come a second time: the strip will make up for it. */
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
        turnsOfHead += 1
        unread = undefined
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
        isAnswered ||= unread === undefined
      }
    } finally {
      busy = false
      for (const resolve of waiting.splice(0)) resolve()
    }
  }

  function drained(): Promise<void> {
    return new Promise((resolve) => waiting.push(resolve))
  }

  /* The promise resolves when the first-page queue is empty. */
  function queue(): Promise<void> {
    const done = drained()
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
        depth += page.data.length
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

  function failureOfHead(): ListFailure | undefined {
    return unread && { ...unread, hasRows: shown.value !== undefined }
  }

  /* Unlike `refreshHead` it does not end before the rows are read, or it would be taken for done. */
  async function readLive(): ReturnType<LiveList['read']> {
    const known = turnsOfHead
    if (!busy) {
      const left = (): number => Math.max(suspendedUntil, droppedUntil) - Date.now()
      for (let wait = left(); wait > 0; wait = left()) {
        // oxlint-disable-next-line no-await-in-loop -- another own edit has moved the end of the window
        await new Promise((resolve) => {
          setTimeout(resolve, wait)
        })
      }
      if (hasLeft) return undefined
    }
    /* A request that has left meanwhile brings the change too. */
    await (busy || turnsOfHead !== known ? queue() : head(false))
    return failureOfHead()
  }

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
    /* Off the screen too: the selection may hold such a row. */
    reportRemoved(predicate)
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
  if (cached !== undefined) {
    swap(request, cached)
    pageSize = cached.data.length
  }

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
  offerList(live)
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
      hasLeft = true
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
    onRemoved(listener) {
      removals.add(listener)
      return () => void removals.delete(listener)
    },
  }
}
