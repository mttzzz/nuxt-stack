import { setTimeout as sleep } from 'node:timers/promises'

import { StorageError, StorageObjectTooLargeError } from './errors.ts'

/* DO Spaces изредка отвечает 5xx (SlowDown, InternalError) или не отвечает вовсе. 4xx повтор не вылечит: дело в ключе, подписи
   или политике бакета. Ошибка листинга приходит от Bun без статуса, поэтому повторяется любая. */
function isTransient(error: unknown): boolean {
  if (error instanceof StorageObjectTooLargeError) return false
  return !(error instanceof StorageError) || error.status >= 500
}

const PAUSES_MS = [200, 400]

/** Операция с повтором сбоев, которые могут пройти сами: до трёх попыток, одна за другой. */
export async function withRetry<T>(operation: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    const pause = PAUSES_MS[attempt]
    if (pause === undefined || !isTransient(error)) throw error
    await sleep(pause)
    return withRetry(operation, attempt + 1)
  }
}
