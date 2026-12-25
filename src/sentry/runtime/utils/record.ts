import { attempt, lineOf } from './log-call.ts'
import { outlet, type Problem } from './outlet.ts'

/* Как склеил бы SDK. */
const textOf = (args: readonly unknown[]): string => args.map((arg) => attempt(() => String(arg)) ?? '?').join(' ')

/** Ловит то, что потом будет ловить сам SDK: непойманные ошибки, отклонённые промисы, чужие строки консоли. Возвращает функцию, после которой
 *  молчит. Обёртки консоли остаются: поверх мог встать кто-то ещё, и из середины себя не вынуть. */
export function record(): () => void {
  let isDone = false
  function notice(problem: Problem): void {
    if (!isDone) outlet.take?.(problem)
  }

  window.addEventListener('error', ({ message, filename, lineno, colno, error }) => {
    notice({
      level: 'error',
      mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
      thrown: error || message,
      frame: { filename, lineno, colno, function: '?', in_app: true },
    })
  })
  window.addEventListener('unhandledrejection', ({ reason }) => {
    notice({
      level: 'error',
      mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false },
      thrown: reason,
    })
  })
  const levels = { warn: 'warning', error: 'error' } as const
  const { warn, error } = console
  const natives = { warn, error }
  outlet.print = (method, args) => {
    natives[method].apply(console, args)
  }
  for (const method of ['warn', 'error'] as const) {
    console[method] = function write(...args: unknown[]): void {
      if (!isDone) {
        outlet.take?.({
          level: levels[method],
          mechanism: { type: 'auto.core.capture_console', handled: true },
          ...lineOf(write, textOf(args), args),
        })
      }
      natives[method].apply(console, args)
    }
  }
  return () => {
    isDone = true
  }
}
