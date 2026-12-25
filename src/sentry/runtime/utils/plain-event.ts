import type { Event, Exception, StackFrame } from '@sentry/core'

import { attempt } from './log-call.ts'
import { describeNonError } from './non-error.ts'
import type { Line, Noticed, Problem } from './outlet.ts'
import { isUnwanted } from './unwanted.ts'

/* СОБЫТИЕ БЕЗ SDK: страницу закрыли раньше, чем он загрузился, или его чанк не пришёл. Оно беднее обычного — текст, стек и метки, — но
   отсеивается теми же правилами и попадает в тот же issue. Аргументов логгера и консоли в нём нет: вычистить из них секреты по именам
   полей здесь некому. */

export interface SessionOutcome {
  status: 'ok' | 'crashed'
  errors: number
}

/** Отправка мимо SDK. Ставит её скрипт из <head> (../../build/early-beacon.ts), и только если этот документ не молчит. */
export interface PlainSender {
  event: (event: Event) => void
  /** Отметка сеанса для Release Health. */
  session: (outcome: SessionOutcome) => void
}

declare global {
  interface Window {
    __nuxtStackSentry?: PlainSender
  }
}

export interface PlainRules {
  ignoreErrors: readonly (string | RegExp)[]
  documentUrls: ReadonlySet<string>
}

/* Так SDK сам помечает отправленное: загрузится позже — второго события по той же ошибке не будет. */
const SENT = '__sentry_captured__'
const MAX_CAUSES = 5

/* `at имя (адрес:1:2)` у Chromium, `имя@адрес:1:2` у WebKit и Firefox; имени может не быть. */
const FRAME =
  /^\s*(?:at (?:async )?)?(?:(?<name>.*?)(?: \(|@))??(?<file>[\w-]+:\/\/.*?|<anonymous>|\[native code\])(?::(?<line>\d+):(?<column>\d+))?\)?$/u

/** Место сбоя — последним, как принято у Sentry. */
function framesOf(stack = ''): StackFrame[] {
  const frames: StackFrame[] = []
  for (const text of stack.split('\n')) {
    /* Первой строкой у Chromium стоит текст ошибки, и адрес бывает и в нём. */
    const { name, file, line, column } = (!text.includes('Error: ') && FRAME.exec(text)?.groups) || {}
    if (file === undefined) continue
    frames.unshift({ filename: file, function: name || '?', lineno: Number(line), colno: Number(column), in_app: true })
  }
  return frames
}

const stackOf = ({ stack }: Error): { frames: StackFrame[] } => ({ frames: framesOf(stack) })

/** Ошибка с причинами; исходная — последней. */
function chainOf(error: Error): Exception[] {
  const values: Exception[] = []
  for (let link: unknown = error; link instanceof Error && values.length < MAX_CAUSES; link = link.cause) {
    values.unshift({ type: link.name, value: link.message, stacktrace: stackOf(link) })
  }
  return values
}

/* Причина — поле `error` объекта, как у logger-report.ts; секреты вычистит отправка. */
function titleOf({ tag, message, args }: Line): string {
  const causes = args.map((arg) => attempt((): unknown => Object(arg).error?.message ?? Object(arg).error))
  const cause = causes.find((text) => typeof text === 'string')
  return `[${tag}] ${message}${cause === undefined ? '' : `: ${cause}`}`
}

/** Карты исходников файлов, названных в событии: свой id каждый чанк кладёт в глобал под стеком, снятым в нём самом. */
function sourceMapsOf(event: Event): NonNullable<Event['debug_meta']> {
  const text = JSON.stringify(event)
  const ids: Record<string, string> = Reflect.get(globalThis, '_sentryDebugIds') ?? {}
  const images = Object.entries(ids).flatMap(([stack, id]) => {
    const file = framesOf(stack).at(-1)?.filename
    return file !== undefined && text.includes(file)
      ? [{ type: 'sourcemap' as const, code_file: file, debug_id: id }]
      : []
  })
  return { images }
}

/* Вид — итоговый, к какому события SDK приводит readable-title.ts. Поймавшего, если его не назвали, SDK сам называет так же. */
function describe(problem: Problem): Event {
  const { level, mechanism = { type: 'generic', handled: true }, thrown, line } = problem
  const tags = line?.tag === undefined ? undefined : { source: line.tag }
  if (thrown instanceof Error) {
    const values = chainOf(thrown)
    values.at(-1)!.mechanism = mechanism
    return { level, tags, exception: { values } }
  }
  if (!line) return { level, exception: { values: [describeNonError(problem, mechanism)] } }
  const stacktrace = stackOf(line.site)
  if (tags) {
    return { level, tags, message: titleOf(line), threads: { values: [{ stacktrace, crashed: false, current: true }] } }
  }
  const type = level === 'warning' ? 'console.warn' : 'console.error'
  return { level, exception: { values: [{ type, value: line.message, stacktrace, mechanism }] } }
}

/** `undefined` — отправлять нечего: шум, ожидаемый отказ, чужой код. */
export function plainEvent(problem: Problem, { ignoreErrors, documentUrls }: PlainRules): Event | undefined {
  const event = describe(problem)
  if (problem.line && !event.tags) event.logger = 'console'

  const { type, value = event.message ?? '' } = event.exception?.values?.at(-1) ?? {}
  const isIgnored = ignoreErrors.some((pattern) =>
    [value, `${type}: ${value}`].some((text) =>
      typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text),
    ),
  )
  return isIgnored || isUnwanted(event, problem.thrown, documentUrls) ? undefined : event
}

/** Отправляет замеченное без SDK. Одну ошибку разными дорогами — один раз. */
export function sendPlain({ thrown, event }: Noticed, sender: PlainSender): void {
  if (thrown instanceof Error) {
    if (Reflect.get(thrown, SENT) === true) return
    Reflect.defineProperty(thrown, SENT, { value: true })
  }
  sender.event({ ...event, debug_meta: sourceMapsOf(event) })
}
