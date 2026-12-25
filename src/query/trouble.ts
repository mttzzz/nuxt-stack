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
}

/* `meta` — у места, а не у ключа: одно чтение бывает и счётчиком в меню, и вкладкой, которая его и показывает. В `query.meta` остаётся
   пометка того, кто пришёл последним. */
const isExpected = (query: Query): boolean =>
  query.observers.some(({ options: { enabled, meta } }) => {
    const isOn: unknown = typeof enabled === 'function' ? enabled(query) : enabled
    return isOn !== false && meta?.ownFailure !== true
  })

/* Перечитывание без данных снимает с запроса ошибку до ответа: названный сбой помним, иначе полоска мигала бы на каждой попытке. */
const isUnanswered = (query: Query): boolean => query.state.status === 'pending' && query.state.fetchStatus !== 'idle'

/** `before` — что уже сказано. */
export function readTrouble(client: QueryClient, before?: ReadTrouble): ReadTrouble | undefined {
  const isOutage = judges.get(client)
  if (isOutage === undefined) return undefined
  const isSilent = (error: unknown): boolean => !isSaid(error) && isOutage(error)
  const shown = client
    .getQueryCache()
    .getAll()
    .filter((query) => query.isActive())
  const queries = shown.filter((query) => {
    const { state } = query
    if (state.status !== 'error') return isUnanswered(query) && before?.queries.includes(query)
    return isExpected(query) && isSilent(state.error)
  })
  const reads = [...directReads].filter((read) => {
    const error = read.error()
    return error !== undefined && isSilent(error)
  })
  if (queries.length + reads.length === 0) return undefined
  const isPartial =
    shown.some((query) => isExpected(query) && query.state.data !== undefined) ||
    [...directReads].some((read) => read.hasData())
  /* Не пришло продолжение бесконечного списка: показанное свежее, не хватает следующей страницы. */
  const isMissing =
    reads.length > 0 ||
    queries.some(({ state }) => state.data === undefined || state.fetchMeta?.fetchMore !== undefined)
  if (isMissing) return { queries, reads, isPartial }
  return { queries, reads, isPartial, staleSince: Math.min(...queries.map(({ state }) => state.dataUpdatedAt)) }
}
