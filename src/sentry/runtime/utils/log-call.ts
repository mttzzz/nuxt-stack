import type { Problem } from './outlet.ts'

/* Вызов логгера или консоли: откуда позвали и с чем. Отдельно от logger-report.ts: тот нужен вкладке вместе с SDK, а это — до него. */

type Caller = (...args: never[]) => unknown

/** Ошибка, чей стек начинается с того, кто вызвал `caller`. Метода нет в Firefox: там кадр `caller` остаётся, но место вызова ниже него всё
 *  равно различает события. */
export function siteOf(caller: Caller): Error {
  const site = new Error('call site')
  Error.captureStackTrace?.(site, caller)
  return site
}

/** Аргументы чужие, и логгер не должен ронять вызывающего: отозванный Proxy бросает уже на `instanceof`, геттер — при чтении. */
export function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

export const errorAmong = (args: readonly unknown[]): Error | undefined =>
  attempt(() => args.find((arg) => arg instanceof Error))

/** Строка, написанная вызовом `caller`. */
export const lineOf = (
  caller: Caller,
  message: string,
  args: unknown[],
  tag?: string,
): Pick<Problem, 'thrown' | 'line'> => ({
  thrown: errorAmong(args),
  line: { tag, message, args, site: siteOf(caller) },
})
