import { attempt, lineOf } from './log-call.ts'
import { outlet, type Problem } from './outlet.ts'

/* As the SDK would join them. */
const textOf = (args: readonly unknown[]): string => args.map((arg) => attempt(() => String(arg)) ?? '?').join(' ')

/** Catches what the SDK itself will catch later: uncaught errors, rejected promises, other code's console
 *  lines. Returns a function after which it stays silent. The console wrappers remain: someone else may have
 *  wrapped over them, and a wrapper cannot be pulled out of the middle. */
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
