/* СБОЙ ЧТЕНИЯ, О КОТОРОМ СТРАНИЦА МОЛЧИТ. Запрос на экране упал, а его ошибку никто не прочёл: пустой ответ страница рисует как «ничего нет»,
   а прежние данные — как свежие. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { type DirectRead, directReads } from '../errors/direct-reads.ts'
import { isSaid } from '../errors/said.ts'

/* Только клиенты из `createQueryClient`: чужой разбирает ошибки по-своему и говорит о них сам. */
const judges = new WeakMap<QueryClient, (error: unknown) => boolean>()

/* Когда спросили и сколько человек ждёт ответа. Счёт начинает сам запрос, а не осмотр: тот опаздывал бы на секунду, а начатое на странице, с
   которой ушли, досталось бы следующей. Повторы — то же ожидание. В `ms` — только время на экране: осматриваем раз в секунду, и шаг длиннее —
   это сон вкладки. */
const waits = new WeakMap<Query | DirectRead, { askedAt: number; seenAt: number; ms: number }>()
const MAX_STEP_MS = 2000

/** `isOutage` — виноваты сервер или связь. Отказ по делу (403, 404) повтором не лечится, и слова для него — у страницы. */
export function judgeOutages(client: QueryClient, isOutage: (error: unknown) => boolean): void {
  judges.set(client, isOutage)
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'fetch') return
    waits.set(event.query, { askedAt: Date.now(), seenAt: Date.now(), ms: 0 })
  })
}

export interface ReadTrouble {
  /** Отказали. */
  queries: readonly Query[]
  /** Молчат без отказа. */
  slow: readonly Query[]
  reads: readonly DirectRead[]
  slowReads: readonly DirectRead[]
  /** Когда осмотрели: ответ новее — сбоя уже нет. */
  seenAt: number
  /** С какого времени данные на экране не обновлялись; нет — они не пришли вовсе. */
  staleSince?: number
  /** Другое чтение этой страницы удалось; неважное (`ownFailure`: меню, счётчик) не в счёт. */
  isPartial: boolean
  /** Отказа не было: сервер просто долго не отвечает. */
  isSlow: boolean
}

/* Отказ уже был, но запрос ещё повторяет сам: на выкатке второй ответ приходит через секунду, и полоска мигнула бы. */
const REFUSED_MS = 3000
/* Молчит без отказа: шлюз ждал бы его минуты, а человек смотрит на пустой экран. */
const SLOW_MS = 10_000

/* Сбой этого чтения страница уже назвала сама. Новая попытка стирает его вместе с её словами, а кончатся попытки — слова вернутся: полоска в
   промежутке сменяла бы их своими по кругу. */
const ownWords = new WeakSet<Query>()

/* `meta` — у места, а не у ключа: одно чтение бывает и счётчиком в меню, и вкладкой, которая его и показывает. В `query.meta` остаётся
   пометка того, кто пришёл последним. */
const isExpected = (query: Query): boolean =>
  query.observers.some(({ options: { enabled, meta } }) => {
    const isOn: unknown = typeof enabled === 'function' ? enabled(query) : enabled
    return isOn !== false && meta?.ownFailure !== true
  })

/* Данные в кеше есть, а место просило свежих и показывает заготовку, пока они не придут (`isFetchedAfterMount`). */
const isAwaited = ({ observers }: Query): boolean =>
  observers.some((one) => one.options.refetchOnMount === 'always' && !one.getCurrentResult().isFetchedAfterMount)

/* Ответа ждут: первого — любого, следующего — только если он уже отказал. Долгое обновление показанного — не беда. */
const isUnanswered = (query: Query): boolean => {
  const { status, fetchStatus, fetchFailureCount } = query.state
  if (fetchStatus === 'idle') return false
  return status === 'pending' || (status === 'success' && (fetchFailureCount > 0 || isAwaited(query)))
}

/** Сколько уже ждём ответа на этот запрос. `since` — когда спросили, если запрос не из vue-query. */
function waitedFor(read: Query | DirectRead, since?: number): number {
  const now = Date.now()
  const known = waits.get(read)
  const isKnown = known !== undefined && (since === undefined || since === known.askedAt)
  const { askedAt, seenAt, ms } = isKnown ? known : { askedAt: since ?? now, seenAt: since ?? now, ms: 0 }
  const waited = document.visibilityState === 'hidden' ? ms : ms + Math.min(now - seenAt, MAX_STEP_MS)
  waits.set(read, { askedAt, seenAt: now, ms: waited })
  return waited
}

/** Ответа нет так долго, что соединение могло умереть. */
export function isHung(query: Query): boolean {
  const askedAt = waits.get(query)?.askedAt
  return askedAt !== undefined && Date.now() - askedAt >= SLOW_MS
}

/** На экране есть чтение, которое ждёт ответа: посмотреть на него надо ещё раз. */
export const isWaiting = (client: QueryClient): boolean =>
  judges.has(client) &&
  (client
    .getQueryCache()
    .getAll()
    .some((query) => query.isActive() && isUnanswered(query) && isExpected(query)) ||
    [...directReads].some((read) => read.asking?.() !== undefined))

/** `before` — что уже сказано. */
export function readTrouble(client: QueryClient, before?: ReadTrouble): ReadTrouble | undefined {
  const isOutage = judges.get(client)
  if (isOutage === undefined) return undefined
  const isSilent = (error: unknown): boolean => !isSaid(error) && isOutage(error)
  const shown = client
    .getQueryCache()
    .getAll()
    .filter((query) => query.isActive())
  const slow: Query[] = []
  const queries = shown.filter((query) => {
    const { state } = query
    if (state.status === 'success') ownWords.delete(query)
    if (state.status === 'error' && isSaid(state.error)) ownWords.add(query)
    /* Сказанное помним до ответа: новая попытка снимает с запроса ошибку и начинает ждать сначала, и полоска мигала бы на каждой. */
    const isStillAsked = before !== undefined && state.fetchStatus !== 'idle' && state.dataUpdatedAt <= before.seenAt
    if (isStillAsked && before.queries.includes(query)) return true
    if (!isUnanswered(query)) return state.status === 'error' && isExpected(query) && isSilent(state.error)
    const waited = waitedFor(query)
    if (!isExpected(query)) return false
    const isNamed = isStillAsked && before.slow.includes(query)
    if (state.fetchFailureCount > 0) {
      return (isNamed || waited >= REFUSED_MS) && !ownWords.has(query) && isSilent(state.fetchFailureReason)
    }
    if (isNamed || waited >= SLOW_MS) slow.push(query)
    return false
  })
  const slowReads: DirectRead[] = []
  const reads = [...directReads].filter((read) => {
    const error = read.error()
    if (error !== undefined) return isSilent(error)
    const asking = read.asking?.()
    if (asking === undefined) return false
    /* As above: what has been said stays until the answer, not until the next attempt. */
    if (before?.reads.includes(read)) return true
    const waited = waitedFor(read, asking.since)
    const isNamed = before?.slowReads.includes(read) === true
    if (asking.error !== undefined) return (isNamed || waited >= REFUSED_MS) && isSilent(asking.error)
    if (isNamed || waited >= SLOW_MS) slowReads.push(read)
    return false
  })
  const seenAt = Date.now()
  if (queries.length + reads.length === 0) {
    if (slow.length + slowReads.length === 0) return undefined
    return { queries, slow, reads, slowReads, seenAt, isPartial: false, isSlow: true }
  }
  const isPartial =
    shown.some((query) => isExpected(query) && query.state.data !== undefined) ||
    [...directReads].some((read) => read.hasData())
  /* Не пришло продолжение бесконечного списка: показанное свежее, не хватает следующей страницы. */
  const isMissing =
    reads.some((read) => read.staleSince?.() === undefined) ||
    queries.some(({ state }) => state.data === undefined || state.fetchMeta?.fetchMore !== undefined)
  if (isMissing) return { queries, slow, reads, slowReads, seenAt, isPartial, isSlow: false }
  const loadedAt = [
    ...queries.map(({ state }) => state.dataUpdatedAt),
    ...reads.flatMap((read) => read.staleSince?.() ?? []),
  ]
  return { queries, slow, reads, slowReads, seenAt, isPartial, isSlow: false, staleSince: Math.min(...loadedAt) }
}
