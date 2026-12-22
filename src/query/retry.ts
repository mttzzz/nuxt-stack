/* ПОВТОРЫ ЧТЕНИЙ без vue-query: их берут и клиент запросов, и транспорт таблиц, которому vue-query не нужен. */

import { describeFailure, type Failure } from '../errors/index.ts'

export const RETRIES = 4

export type Verdict = Pick<Failure, 'kind' | 'status' | 'offline'>

/* Лечится временем: ответа нет или шлюз отдал 502–504. Без сети не повторяем — ошибка видна сразу, а перечитает возврат сети; разрыв
   при живой сети повторяем. */
export function isTransient({ kind, offline }: Verdict): boolean {
  return !offline && (kind === 'network' || kind === 'timeout' || kind === 'unavailable')
}

/* 1, 2, 4, 8 с; разброс 50–100 %, чтобы после выкатки вкладки не били в под одной волной. */
export function backoff(attempt: number): number {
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
