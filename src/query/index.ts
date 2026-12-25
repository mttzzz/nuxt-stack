/* КЛИЕНТ VUE-QUERY проекта: что повторять, что делать без сети, после возврата на вкладку и куда сообщать о сбоях. Тостов нет:
   текст ошибки строит `createFailureText` из `/errors`. Без виртуальных модулей: грузится в `bun test`. */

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

export { type DirectRead, watchDirectRead } from '../errors/direct-reads.ts'
export { retryRead, shouldRetry } from './retry.ts'

const REPORT_EVERY_MS = 10 * 60_000

/**
 * Перечитать после записи. Чтение, начатое до неё, ответит старыми данными: когда данные уже есть, `invalidateQueries` заменяет его
 * сам, а первое чтение присоединил бы к себе, поэтому оно отменяется.
 */
export async function readAfterWrite(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.cancelQueries({ queryKey, predicate: (query) => query.state.data === undefined })
  await client.invalidateQueries({ queryKey })
}

export interface ReadFailureReport {
  kind: FailureKind
  queryKey: QueryKey
  /** Были ли данные на экране: плашка поверх них или пустой экран. */
  hadData: boolean
  /* Строки, а не сама ошибка: событие с `Error` «Failed to fetch» выбросил бы фильтр сетевых сбоев Sentry. */
  errorName: string
  errorMessage: string
}

type QueryDefaults = NonNullable<DefaultOptions['queries']>
type MutationDefaults = NonNullable<DefaultOptions['mutations']>

export interface QueryClientSettings {
  /** Общего верного значения нет: где свежесть держат кадры сокета — `Infinity`, где нет — 0. */
  staleTime: number
  /** Перечитывать ли по возврату на вкладку: `true` — устаревшее, число — то, что старше стольких мс. Помеченное — всегда. */
  refetchOnReturn: boolean | number
  /** Повторы чтения при обрыве и 502–504, паузы 1–2–4–8 с. `0` — решает кнопка «Повторить». */
  retries?: number
  /** Для своего клиента API: код ответа, `0` — ответа нет, `undefined` — это не сбой вызова, не повторять. */
  statusOf?: (error: unknown) => number | undefined
  /** Каждый 401 чтения и записи, сразу. */
  onUnauthorized?: (error: unknown) => void
  defaultOptions?: Omit<DefaultOptions, 'queries' | 'mutations'> & {
    queries?: Omit<QueryDefaults, 'retry' | 'networkMode' | 'staleTime' | 'refetchOnWindowFocus' | 'refetchOnReconnect'>
    mutations?: Omit<MutationDefaults, 'retry' | 'networkMode'>
  }
  /** Чтение осталось без ответа или упало в своём коде: раз в 10 минут на запрос, без наблюдателей молчит. */
  onReadFailure?: (report: ReadFailureReport) => void
  /** Каждая упавшая запись. */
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

/* ПРАВКА ЗАСТАЛА ЧТЕНИЕ. Когда данные уже есть, библиотека начинает его заново, а первую загрузку, чтение без экрана и любое при
   `cancelRefetch: false` оставляет. Ответ собран, возможно, до правки, но пометку «устарело» снимает: экран держал бы старое до следующей
   правки. Поэтому такой ответ помечаем снова. Не обрываем: под частыми правками первая загрузка не кончилась бы вовсе. */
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
    /* Чтение начали заново уже после правки: ответ свежий. */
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
    /* Ответ с кодом уже видел сервер; без сети сообщать не о чем. */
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
        /* Библиотека считает, что сеть есть, пока не увидит `offline`: страница, открытая без сети или проспавшая событие, не заметила бы и
           её возврата, и чтение осталось бы с ошибкой. */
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
        /* `online` по умолчанию копит запись без сети и отправляет сам, когда человек уже ушёл со страницы, а чтение оставляет
           без ответа и без ошибки. */
        networkMode: 'always',
        /* При `always` библиотека сама выключает перечитывание по возврату сети, и упавшая без сети страница так и осталась бы с
           ошибкой. После настроек проекта: принесённое оттуда `false` вернуло бы это. */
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
