/* КЛИЕНТ VUE-QUERY проекта: что повторять, что делать без сети, после возврата на вкладку и куда сообщать о сбоях. Тостов нет:
   текст ошибки строит `createFailureText` из `/errors`. Без виртуальных модулей: грузится в `bun test`. */

import {
  type DefaultOptions,
  MutationCache,
  type MutationMeta,
  type Query,
  QueryCache,
  QueryClient,
  type QueryKey,
} from '@tanstack/vue-query'

import { isFields } from '../errors/fields.ts'
import { describeFailure, type Failure, type FailureKind } from '../errors/index.ts'

const RETRIES = 4
const REPORT_EVERY_MS = 10 * 60_000

type Verdict = Pick<Failure, 'kind' | 'status' | 'offline'>

/* Лечится временем: ответа нет или шлюз отдал 502–504. Без сети не повторяем — ошибка видна сразу, а перечитает возврат сети; разрыв
   при живой сети повторяем. */
function isTransient({ kind, offline }: Verdict): boolean {
  return !offline && (kind === 'network' || kind === 'timeout' || kind === 'unavailable')
}

/* 1, 2, 4, 8 с; разброс 50–100 %, чтобы после выкатки вкладки не били в под одной волной. */
function backoff(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000) * (0.5 + Math.random() * 0.5)
}

/** Правило повторов отдельно: у запроса с первого экрана бывают свой потолок и свои паузы. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < RETRIES && isTransient(describeFailure(error))
}

/* Пауза, а после неё — ожидание видимой вкладки и сети: повтор из фона iOS убивает. */
function beforeRetry(delay: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    let elapsed = false
    const listening = new AbortController()
    const timer = setTimeout(() => {
      elapsed = true
      settle()
    }, delay)
    function settle() {
      /* Не булево: вне браузера `onLine` нет вовсе. */
      const online: unknown = globalThis.navigator?.onLine
      const ready = globalThis.document?.visibilityState !== 'hidden' && online !== false
      if (!signal?.aborted && !(elapsed && ready)) return
      listening.abort()
      clearTimeout(timer)
      if (signal?.aborted) reject(signal.reason)
      else resolve()
    }
    const options = { signal: listening.signal }
    signal?.addEventListener('abort', settle, options)
    globalThis.addEventListener?.('online', settle, options)
    globalThis.document?.addEventListener('visibilitychange', settle, options)
    settle()
  })
}

/** Тот же повтор для чтений мимо vue-query (таблица, лента на своём `$fetch`): `$fetch` сам больше не повторяет. */
export async function retryRead<T>(
  run: () => Promise<T>,
  { signal, retries = RETRIES }: { signal?: AbortSignal; retries?: number } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- повторы идут по очереди
      return await run()
    } catch (error) {
      if (signal?.aborted || attempt >= retries || !isTransient(describeFailure(error))) throw error
      // oxlint-disable-next-line no-await-in-loop -- пауза между попытками
      await beforeRetry(backoff(attempt), signal)
    }
  }
}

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
    queries?: Omit<QueryDefaults, 'retry' | 'networkMode' | 'staleTime' | 'refetchOnWindowFocus'>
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

  return new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        const verdict = verdictOf(error, statusOf)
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
        /* При `networkMode: 'always'` библиотека сама выключает перечитывание по возврату сети, и упавшая без сети страница так и
           осталась бы с ошибкой. */
        refetchOnReconnect: true,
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
        retry: (failureCount, error) => failureCount < retries && isTransient(verdictOf(error, statusOf)),
      },
      mutations: { ...defaultOptions?.mutations, networkMode: 'always', retry: 0 },
    },
  })
}
