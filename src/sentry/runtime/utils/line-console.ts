import { format } from 'node:util'

import { attempt } from './log-call.ts'
import { hiddenIn } from './refused-values.ts'
import { cleanText, printableLine } from './server-text.ts'

/* The marker is shared via `Symbol.for`: the Sentry entry and the application are different build entries,
   and each may have its own module. */
const NATIVE = Symbol.for('nuxt-stack.native-console')
const METHODS = ['debug', 'info', 'log', 'warn', 'error'] as const
type Method = (typeof METHODS)[number]
type Print = (...values: unknown[]) => void

/* The console does the substitutions (`%s`) itself, but here it receives an already finished string. A refusal by Postgres is left as it is, `%s`
   and all: a finished string could no longer be cleaned by the error's own words. */
function lineOf(values: readonly unknown[]): string {
  const [first, ...rest] = values
  const text =
    typeof first === 'string' && rest.length > 0 && first.includes('%') && hiddenIn(rest).length === 0
      ? attempt(() => format(first, ...rest))
      : undefined
  return printableLine(text === undefined ? values : [cleanText(text)])
}

/**
 * The production console: a record is one line without secrets, whoever writes it. h3 and Better Auth print
 * bypassing the logger: an uncaught error in full, with its fields and source code frame. Installed before
 * Sentry: the SDK wraps it from above and receives the original arguments.
 */
export function installLineConsole(): void {
  for (const method of METHODS) {
    const native: Print = console[method].bind(console)
    console[method] = Object.assign((...values: unknown[]) => native(lineOf(values)), { [NATIVE]: native })
  }
}

/** The console without this wrapper: for a line that the logger has already assembled and sanitized. */
export function nativeConsole(method: Exclude<Method, 'log'>): Print {
  const native: unknown = Reflect.get(console[method], NATIVE)
  return typeof native === 'function' ? (...values) => void Reflect.apply(native, console, values) : console[method]
}
