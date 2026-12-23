import { format } from 'node:util'

import { attempt } from './logger-report.ts'
import { cleanText, printableLine } from './server-text.ts'

/* Метка общая через `Symbol.for`: вход Sentry и приложение — разные входы сборки, и модуль у каждого может быть свой. */
const NATIVE = Symbol.for('nuxt-stack.native-console')
const METHODS = ['debug', 'info', 'log', 'warn', 'error'] as const
type Method = (typeof METHODS)[number]
type Print = (...values: unknown[]) => void

/* Подстановки (`%s`) делает сама консоль, а в неё уходит уже готовая строка. */
function lineOf(values: readonly unknown[]): string {
  const [first, ...rest] = values
  const text =
    typeof first === 'string' && rest.length > 0 && first.includes('%')
      ? attempt(() => format(first, ...rest))
      : undefined
  return printableLine(text === undefined ? values : [cleanText(text)])
}

/**
 * Консоль прода: запись — одна строка без секретов, кто бы её ни писал. Мимо логгера печатают h3 и Better Auth: непойманную ошибку — целиком,
 * с полями и кадром исходника. Ставится до Sentry: SDK оборачивает её сверху и получает исходные аргументы.
 */
export function installLineConsole(): void {
  for (const method of METHODS) {
    const native: Print = console[method].bind(console)
    console[method] = Object.assign((...values: unknown[]) => native(lineOf(values)), { [NATIVE]: native })
  }
}

/** Консоль без этой обёртки — для строки, которую логгер уже собрал и очистил. */
export function nativeConsole(method: Exclude<Method, 'log'>): Print {
  const native: unknown = Reflect.get(console[method], NATIVE)
  return typeof native === 'function' ? (...values) => void Reflect.apply(native, console, values) : console[method]
}
