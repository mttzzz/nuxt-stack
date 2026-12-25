import { setTimeout as delay } from 'node:timers/promises'

/** Срок на чужую работу: не успела — ошибка. Сама работа при этом не отменяется. */
export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  const timer = new AbortController()
  const expired = delay(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error(`не ответила за ${ms / 1000} с`)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    timer.abort()
  }
}

/** Ждёт состояния, а не времени; не дождался — `false`. */
export async function until(isTrue: () => boolean | Promise<boolean>, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs
  while (Date.now() < deadline) {
    if (await isTrue()) return true
    await delay(50)
  }
  return isTrue()
}
