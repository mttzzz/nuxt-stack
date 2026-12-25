/* СБОЙ ЧТЕНИЯ, О КОТОРОМ СТРАНИЦА МОЛЧИТ. Запрос на экране упал, а его ошибку никто не прочёл: пустой ответ страница рисует как «ничего нет»,
   а прежние данные — как свежие. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { isSaid } from '../errors/said.ts'

/* Только клиенты из `createQueryClient`: чужой разбирает ошибки по-своему и говорит о них сам. */
const judges = new WeakMap<QueryClient, (error: unknown) => boolean>()

/** `isOutage` — виноваты сервер или связь. Отказ по делу (403, 404) повтором не лечится, и слова для него — у страницы. */
export function judgeOutages(client: QueryClient, isOutage: (error: unknown) => boolean): void {
  judges.set(client, isOutage)
}

export interface ReadTrouble {
  queries: readonly Query[]
  /** С какого времени данные на экране не обновлялись; нет — они не пришли вовсе. */
  staleSince?: number
}

export function readTrouble(client: QueryClient): ReadTrouble | undefined {
  const isOutage = judges.get(client)
  if (isOutage === undefined) return undefined
  const queries = client
    .getQueryCache()
    .getAll()
    .filter(
      (query) =>
        query.state.status === 'error' &&
        query.isActive() &&
        query.meta?.ownFailure !== true &&
        !isSaid(query.state.error) &&
        isOutage(query.state.error),
    )
  if (queries.length === 0) return undefined
  if (queries.some(({ state }) => state.data === undefined)) return { queries }
  return { queries, staleSince: Math.min(...queries.map(({ state }) => state.dataUpdatedAt)) }
}
