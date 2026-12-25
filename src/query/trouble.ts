/* СБОЙ ЧТЕНИЯ, О КОТОРОМ СТРАНИЦА МОЛЧИТ. Запрос на экране упал, а его ошибку никто не прочёл: пустой ответ страница рисует как «ничего нет»,
   а прежние данные — как свежие. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { type DirectRead, directReads } from '../errors/direct-reads.ts'
import { isSaid } from '../errors/said.ts'

/* Только клиенты из `createQueryClient`: чужой разбирает ошибки по-своему и говорит о них сам. */
const judges = new WeakMap<QueryClient, (error: unknown) => boolean>()

/** `isOutage` — виноваты сервер или связь. Отказ по делу (403, 404) повтором не лечится, и слова для него — у страницы. */
export function judgeOutages(client: QueryClient, isOutage: (error: unknown) => boolean): void {
  judges.set(client, isOutage)
}

export interface ReadTrouble {
  queries: readonly Query[]
  reads: readonly DirectRead[]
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

/* С какого времени ждём ответа; повторы — то же ожидание. */
const waitingSince = new WeakMap<Query, number>()

/* `meta` — у места, а не у ключа: одно чтение бывает и счётчиком в меню, и вкладкой, которая его и показывает. В `query.meta` остаётся
   пометка того, кто пришёл последним. */
const isExpected = (query: Query): boolean =>
  query.observers.some(({ options: { enabled, meta } }) => {
    const isOn: unknown = typeof enabled === 'function' ? enabled(query) : enabled
    return isOn !== false && meta?.ownFailure !== true
  })

/* Ответа ждут: первого — любого, следующего — только если он уже отказал. Долгое обновление показанного — не беда. */
const isUnanswered = ({ state: { status, fetchStatus, fetchFailureCount } }: Query): boolean =>
  fetchStatus !== 'idle' && (status === 'pending' || (status === 'success' && fetchFailureCount > 0))

/** Сколько уже ждём ответа на этот запрос. */
function waitedFor(query: Query): number {
  const since = waitingSince.get(query) ?? Date.now()
  waitingSince.set(query, since)
  return Date.now() - since
}

/** На экране есть чтение, которое ждёт ответа: посмотреть на него надо ещё раз. */
export const isWaiting = (client: QueryClient): boolean =>
  judges.has(client) &&
  client
    .getQueryCache()
    .getAll()
    .some((query) => query.isActive() && isUnanswered(query) && isExpected(query))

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
    if (!isUnanswered(query)) {
      waitingSince.delete(query)
      return state.status === 'error' && isExpected(query) && isSilent(state.error)
    }
    /* Перечитывание без данных снимает с запроса ошибку до ответа: названный сбой помним, иначе полоска мигала бы на каждой попытке. */
    const waited = waitedFor(query)
    if (before?.isSlow === false && before.queries.includes(query)) return true
    if (!isExpected(query)) return false
    if (state.fetchFailureCount > 0) return waited >= REFUSED_MS && isSilent(state.fetchFailureReason)
    if (waited >= SLOW_MS) slow.push(query)
    return false
  })
  const reads = [...directReads].filter((read) => {
    const error = read.error()
    return error !== undefined && isSilent(error)
  })
  if (queries.length + reads.length === 0) {
    return slow.length === 0 ? undefined : { queries: slow, reads, isPartial: false, isSlow: true }
  }
  const isPartial =
    shown.some((query) => isExpected(query) && query.state.data !== undefined) ||
    [...directReads].some((read) => read.hasData())
  /* Не пришло продолжение бесконечного списка: показанное свежее, не хватает следующей страницы. */
  const isMissing =
    reads.some((read) => read.staleSince === undefined) ||
    queries.some(({ state }) => state.data === undefined || state.fetchMeta?.fetchMore !== undefined)
  if (isMissing) return { queries, reads, isPartial, isSlow: false }
  const loadedAt = [
    ...queries.map(({ state }) => state.dataUpdatedAt),
    ...reads.flatMap((read) => read.staleSince?.() ?? []),
  ]
  return { queries, reads, isPartial, isSlow: false, staleSince: Math.min(...loadedAt) }
}
