import { setTimeout as delay } from 'node:timers/promises'

/** Меняют только тесты пакета: проекту этот модуль недоступен. */
export const limits = {
  /** Шаг: дольше не идут даже сбои чтения страницы с десятком запросов. */
  stepMs: 180_000,
  /** Весь обход: страница занимает около минуты окна, запас — на занятую машину. Адресам и самопроверке — столько же, сколько пустому. */
  walkMs: (pages: number): number => 600_000 + pages * 60_000,
}

/** Срок на чужую работу: не успела — ошибка, `name` в ней — чья. Сама работа при этом не отменяется. */
export async function within<T>(ms: number, work: Promise<T>, name?: string): Promise<T> {
  const timer = new AbortController()
  const expired = delay(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error(`${name === undefined ? '' : `${name}: `}не кончилось за ${ms / 1000} с`)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    timer.abort()
  }
}

/** Ответ, который застал окно уже закрытым, падает: обходу падать из-за него незачем. */
export function quietly(answer: Promise<unknown>): void {
  answer.catch(() => {})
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
