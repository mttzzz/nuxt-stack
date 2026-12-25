/* ОДНО ЧТЕНИЕ для строк, подписей и поиска в селекте: транспорт проекта или `$fetch` с повторами, и срок на всё вместе. */

import { MalformedResponseError } from '../errors/index.ts'
import { retryRead } from '../query/retry.ts'

export interface ReadOptions {
  query: Record<string, unknown>
  signal: AbortSignal
}

/** Свой транспорт вместо `$fetch`: свой клиент API, добавка заголовков. Повторы и форма ответа тогда на нём. */
export type ReadRequest<T> = (url: string, options: ReadOptions) => Promise<T>

type Fetch = (url: string, options: ReadOptions & { retry: 0 }) => Promise<unknown>

/**
 * `$fetch` приложения. Без `retry: 0` повторы ofetch легли бы поверх повторов `retryRead`.
 * `onPause(true, error)` — попытка упала и дальше, если повторять, пауза; `onPause(false)` — идёт попытка.
 */
export function fetchRead<T>(
  isShape: (body: unknown) => body is T,
  onPause?: (paused: boolean, error?: unknown) => void,
): ReadRequest<T> {
  return (url, { query, signal }) =>
    retryRead(
      async () => {
        onPause?.(false)
        /* Nuxt кладёт свой `$fetch` в `globalThis`, а автоимпорта у пакета нет. Через `object`: в проекте тип `$fetch` объявлен и к
           нашему не приводится. */
        const scope: object = globalThis
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- тип `$fetch` объявляет Nuxt */
        const appFetch = Reflect.get(scope, '$fetch') as Fetch
        try {
          const body = await appFetch(url, { query, signal, retry: 0 })
          /* Обрезанный JSON разбирается в строку без ошибки: это обрыв, а не ответ. */
          if (!isShape(body)) throw new MalformedResponseError('ответ не той формы')
          return body
        } catch (error) {
          onPause?.(true, error)
          throw error
        }
      },
      { signal },
    )
}

const DEADLINE_MS = 20_000

/**
 * Срок своим сигналом: `timeout` ofetch снимается с заголовками ответа и не заводится на повторе, поэтому зависшее тело ждали бы
 * вечно. Гонка с обещанием срока освобождает и тот транспорт, что сигнал не слушает.
 */
export async function withDeadline<T>(
  controller: AbortController,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const { signal } = controller
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  const expire = () => controller.abort(new DOMException('Сервер не ответил в срок', 'TimeoutError'))
  let left = DEADLINE_MS
  let since: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  /* Идёт только время на экране: в скрытой вкладке `retryRead` ждёт возврата, и срок кончился бы раньше него. */
  function count(): void {
    clearTimeout(timer)
    if (since !== undefined) left -= Date.now() - since
    since = undefined
    if (globalThis.document?.visibilityState === 'hidden') return
    since = Date.now()
    timer = setTimeout(expire, left)
  }
  count()
  globalThis.document?.addEventListener('visibilitychange', count)
  try {
    return await Promise.race([run(signal), aborted])
  } finally {
    clearTimeout(timer)
    globalThis.document?.removeEventListener('visibilitychange', count)
  }
}
