import { setTimeout as sleep } from 'node:timers/promises'

import { StorageError, StorageObjectTooLargeError } from './errors.ts'

/* DO Spaces occasionally answers 5xx (SlowDown, InternalError) or does not answer at all. A retry will not
   cure a 4xx: the cause is the key, the signature or the bucket policy. A listing error comes from Bun
   without a status, so any such error is retried. */
function isTransient(error: unknown): boolean {
  if (error instanceof StorageObjectTooLargeError) return false
  return !(error instanceof StorageError) || error.status >= 500
}

const PAUSES_MS = [200, 400]

/** An operation with retries of failures that may pass by themselves: up to three attempts, one after another. */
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
