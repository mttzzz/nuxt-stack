/* СТРОКИ БЕСКОНЕЧНОГО СПИСКА по протоколу `/lists`: `{ data, nextCursor, totalItems?, extra? }`. Ни сессии, ни сокета: кто
   смотрит, когда освежить и чем читать — от проекта.

   Запрос первой страницы (загрузка или тихое обновление) летит один: первая страница — пачка SQL, и две одинаковые выборки одной
   вкладки сидели бы в пуле базы вдвоём. Строки не стираются до ответа и подменяются им одним куском. */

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
  /** Только на первой странице. */
  totalItems?: number
  /** Только на первой странице. */
  extra?: Extra
}

/** `idle` — ещё не спрашивали; `pending` — едет первая страница; `error` — смотри `failure`. */
export type RowsStatus = 'idle' | 'pending' | 'fetching-more' | 'success' | 'error'

export interface InfiniteRowsOptions<Row, Extra> {
  url: MaybeRefOrGetter<string>
  /** Выборка без курсора: сортировка, поиск, фильтры. Читается реактивно: сменилась — список перечитывается. */
  query?: () => Record<string, unknown>
  request?: ReadRequest<ListPage<Row, Extra>>
  /** По чему строки узнаются при догрузке и тихом обновлении. По умолчанию `row.id`. */
  rowKey?: (row: Row) => unknown
  /** Чей кеш первой страницы: id пользователя и аккаунта. `undefined` — кеш не читается и не пишется. */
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
  /** Что случилось, пока `status === 'error'`. */
  failure: Readonly<Ref<Failure | undefined>>
  /** На экране ответ прежней выборки или кеша, пусть и пустой, а ответ новой в пути. */
  stale: ComputedRef<boolean>
  hasMore: ComputedRef<boolean>
  isEmpty: ComputedRef<boolean>
  /** Человек у верха списка: тихое обновление подменяет строки сразу. Ставит `useListScroll`. */
  nearTop: Ref<boolean>
  /** Растёт, когда список пора вернуть к началу. Слушает `useListScroll`. */
  scrollTopSeq: Readonly<Ref<number>>
  /** Сколько новых строк ждёт, пока человек в глубине. */
  pendingHeadCount: ComputedRef<number>
  /** Перечитать первую страницу; первый вызов запускает список. */
  refresh: () => Promise<void>
  /** Tells of rows that left the list: `removeRow`, or a quiet refresh that passed one over. The table drops them from its selection.
   *  Returns how to stop. */
  onRemoved: (listener: (isGone: (row: Row) => boolean) => void) => () => void
  /** Следующая страница. После сбоя молчит до `retry()`. */
  loadMore: () => Promise<void>
  retry: () => Promise<void>
  /** Тихо обновить голову по событию: без индикатора и без сдвига строк под руками. В скрытой вкладке — при возврате на неё. */
  refreshHead: () => Promise<void>
  /** Показать отложенные новые строки и вернуться к началу. */
  applyPendingHead: () => Promise<void>
  /**
   * Отложить `refreshHead` на это время: эхо своей же правки и её пачка. `drop` — не отложить, а выбросить: чужая правка, пришедшая в это
   * окно, останется не замеченной до следующего события.
   */
  suspendInvalidation: (ms: number, options?: { drop?: boolean }) => void
  updateRow: (predicate: (row: Row) => boolean, updater: Partial<Row> | ((row: Row) => Row)) => void
  removeRow: (predicate: (row: Row) => boolean) => void
  addRow: (row: Row, position?: 'start' | 'end') => void
}

/* Столько тишины после своей правки покрывает событие от неё же с запасом на склейку кадров. */
const OWN_ECHO_MS = 700
/* Сколько ещё ждать ответ на выборку, которую уже сменили: быстрый освободит место сам, и второй пачки SQL рядом не будет, а зависший
   держал бы новую весь свой срок. */
const REPLACED_GRACE_MS = 3000

interface Request {
  url: string
  query: Record<string, unknown>
  /* Ключ кеша снят при отправке: пока ответ едет, в соседней вкладке могут войти другим. */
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
  /* Последний сбой, пока на него нет ответа: о нём говорит общая полоска. От `failure` отдельно: ту стирает уже новая попытка, и полоска
     мигала бы. `staleSince` — строки на экране целы, но прежние. */
  const unanswered = shallowRef<{ error: unknown; staleSince?: number }>()
  /* The request under way. `isQuiet` — the rows on the screen are whole meanwhile, and only a refusal is worth a word. */
  const asking = shallowRef<Asking & { isQuiet: boolean }>()
  /* Grows with every next page asked for: a request that was cut has no say any more. */
  let turns = 0
  let loadedAt = 0
  const nearTop = shallowRef(true)
  const scrollTopSeq = shallowRef(0)

  /* Выборка ответа на экране: следующая страница продолжает её, а не то, что выбрали только что. `undefined` — ответа нет. */
  const shown = shallowRef<Request>()
  /* Растёт с каждой загрузкой: ответ прежней выборки никуда не попадает. */
  let epoch = 0
  /* Растёт, когда список начинается с головы заново. По курсору этого не узнать: у `offset` он у нового списка тот же. */
  let restarts = 0
  let wantsLoad = false
  let wantsHead: { toTop: boolean } | undefined
  let jumpOnSwap = false
  let failedMore = false
  let suspendedUntil = 0
  let droppedUntil = 0
  let deferred: ReturnType<typeof setTimeout> | undefined
  /* Событие пришло в скрытую вкладку и ещё не прочитано. */
  let missed = false
  /* Счётчик своих правок: ответ первой страницы, отправленной до правки, старее того, что на экране. */
  let edits = 0
  /* Rows of the server's order the list holds, and the rows of one ordinary page: a quiet refresh reads the former anew. */
  let depth = 0
  let pageSize = 0
  const removals = new Set<(isGone: (row: Row) => boolean) => void>()
  let busy = false
  const waiting: (() => void)[] = []
  const flights = new Set<AbortController>()
  /* Из них те, что ждут повтора: базу они не занимают, а слот первой страницы держат. */
  const paused = new Set<AbortController>()

  const current = () => ({ url: toValue(options.url), query: options.query?.() ?? {} })

  function cacheEntry({ url, query }: Omit<Request, 'key'>): string | undefined {
    /* На сервере модуль общий для всех запросов: чужой список утёк бы. */
    if (import.meta.server) return undefined
    const scope = cacheKey?.()
    return scope === undefined ? undefined : JSON.stringify([scope, url, query])
  }

  function selection(): Request {
    const chosen = current()
    return { ...chosen, key: cacheEntry(chosen) }
  }

  function remember(request: Request, page: ListPage<Row, Extra>): void {
    /* Другой ключ к приходу ответа — вошли другим или вышли: чьи это строки, уже не сказать. */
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
    { isQuiet = false, limit }: { isQuiet?: boolean; limit?: number } = {},
  ): Promise<ListPage<Row, Extra>> {
    const params = { ...query, ...(cursor !== null && { cursor }), ...(limit !== undefined && { limit }) }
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
          /* Выборку уже сменили: повторять прежнюю незачем. */
          controller.abort()
        }
      })
    return (
      withDeadline(controller, (signal) => read(url, { query: params, signal }))
        /* Ручка не на `/lists` может не прислать курсор вовсе: это конец списка, а не вечная догрузка первой страницы. */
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

  /** The loaded rows anew, in portions by the cursor: a changed or deleted one must not stay on the screen as it was. */
  async function readLoaded(request: Request): Promise<ListPage<Row, Extra>> {
    const mine = epoch
    /* `loadMore` may add rows while the portions go: what is wanted is asked for again each time. */
    const wanted = () => Math.min(DEPTH, Math.max(depth, rows.value.length))
    const first = await send(request, null, {
      isQuiet: true,
      limit: pageSize > 0 && wanted() > pageSize ? Math.min(PORTION, wanted()) : undefined,
    })
    let { data, nextCursor: cursor } = first
    while (cursor !== null && data.length < DEPTH) {
      /* The selection changed: nobody waits for this answer any more. */
      if (mine !== epoch) break
      /* At the top nobody looks below. Deeper, the rows that new ones pushed down are read too. */
      const above = nearTop.value ? 0 : newcomers(data).length
      const short = wanted() - (data.length - above)
      if (short <= 0) break
      const limit = Math.min(PORTION, DEPTH - data.length, Math.max(short, above))
      // oxlint-disable-next-line no-await-in-loop -- the cursor of a portion comes with the one before
      const next = await send(request, cursor, { isQuiet: true, limit })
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
    /* Всё, о чём просили до старта, эта загрузка и так принесёт. */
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
      pageSize = page.data.length
      status.value = 'success'
      remember(request, page)
      if (jumpOnSwap) {
        jumpOnSwap = false
        jumpToTop()
      }
    } catch (error) {
      if (mine !== epoch) return
      /* Строки прежней выборки не выдают себя за ответ на новую. */
      shown.value = undefined
      rows.value = []
      nextCursor.value = null
      totalItems.value = undefined
      extra.value = undefined
      pending.value = []
      jumpOnSwap = false
      unanswered.value = { error }
      /* Сервер только что отказал: отложенное на время загрузки перечитает «Повторить» или следующее событие. */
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
        ? await send(request, null, { isQuiet: shown.value !== undefined })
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
      /* Строки остаются, а событие уже учтено и второй раз не придёт: догонит полоска. */
      /* Asked again meanwhile: that answer decides. */
      if (mine !== epoch || shown.value === undefined || wantsHead !== undefined) return
      unanswered.value = { error, staleSince: loadedAt }
    }
  }

  async function drain(): Promise<void> {
    busy = true
    try {
      while (wantsLoad || wantsHead !== undefined) {
        /* Запрос, уходящий сейчас, принесёт и то, ради чего отложено или пропущено обновление. */
        clearTimeout(deferred)
        missed = false
        if (wantsLoad) {
          wantsLoad = false
          // oxlint-disable-next-line no-await-in-loop -- в этом и смысл: первая страница летит одна
          await runLoad()
        } else {
          const toTop = wantsHead?.toTop === true
          wantsHead = undefined
          // oxlint-disable-next-line no-await-in-loop -- то же
          await runHead(toTop)
        }
      }
    } finally {
      busy = false
      for (const resolve of waiting.splice(0)) resolve()
    }
  }

  /* Обещание кончается, когда очередь первой страницы пуста. */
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
      /* Список начался с головы заново: эта страница ему не продолжение. */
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
    /* Скрытую вкладку никто не видит, а события идут весь день: читаем один раз, когда на неё вернутся. */
    if (isHidden()) {
      missed = true
      return Promise.resolve()
    }
    const wait = suspendedUntil - Date.now()
    if (wait <= 0) return head(false)
    /* Эхо своей правки от чужой не отличить: событие не выбрасывается, а ждёт конца окна. */
    clearTimeout(deferred)
    deferred = setTimeout(() => void readHead(), wait)
    return Promise.resolve()
  }

  /* Отложенное до окна тишины и пропущенное в скрытой вкладке читают мимо этой проверки: их никто не выбрасывал. */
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
    /* Тихое обновление могло принести эту строку раньше ответа на запись. */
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
      /* Конец списка попадает в первую страницу, только если других нет. */
      data: position === 'start' || page.nextCursor === null ? place(page.data) : page.data,
      totalItems: totalItems.value,
    }))
  }

  const request = selection()
  const cached = request.key === undefined ? undefined : readPage<Row, Extra>(request.key)
  /* `status` остаётся `idle`: свежую страницу принесёт первый `refresh()`. */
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

  /* Вернулся наверх сам: отложенное показываем, как показали бы у верха сразу. Запрос первой страницы, который уже летит, сделает это и без
     второго. */
  watch(nearTop, (isTop) => {
    if (isTop && pending.value.length > 0 && !busy) void readHead()
  })

  function onVisible(): void {
    if (missed && !isHidden()) void readHead()
  }
  /* На сервере область компонента не закрывается: слушатель копился бы на каждый запрос. */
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
    onRemoved(listener) {
      removals.add(listener)
      return () => void removals.delete(listener)
    },
  }
}
