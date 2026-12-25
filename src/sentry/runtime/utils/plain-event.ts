import type { Event, Exception, StackFrame } from '@sentry/core'

import { causeAmong } from './log-call.ts'
import { describeNonError } from './non-error.ts'
import type { Line, Noticed, Problem } from './outlet.ts'
import { isUnwanted } from './unwanted.ts'

/* AN EVENT WITHOUT THE SDK: the page was closed before the SDK loaded, or its chunk did not arrive. The event is poorer than a regular one
   (text, stack and tags), but is filtered by the same rules and lands in the same issue. It has no logger or console arguments: there is
   nothing here to scrub secrets from them by field names. */

export interface SessionOutcome {
  status: 'ok' | 'unhandled'
  errors: number
}

/** Sending without the SDK. The script from <head> (../../build/early-beacon.ts) installs it, and only if this document is not silent. */
export interface PlainSender {
  event: (event: Event) => void
  /** Session mark for Release Health. */
  session: (outcome: SessionOutcome) => void
  /** Native `fetch`: later both the package and third-party code replace it. */
  fetch: typeof fetch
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

/* This is how the SDK itself marks what was sent: if it loads later, there is no second event for the same error. */
const SENT = '__sentry_captured__'
const MAX_CAUSES = 5

/* `at name (url:1:2)` in Chromium, `name@url:1:2` in WebKit and Firefox; the name may be absent. */
const FRAME =
  /^\s*(?:at (?:async )?)?(?:(?<name>.*?)(?: \(|@))??(?<file>[\w-]+:\/\/.*?|<anonymous>|\[native code\])(?::(?<line>\d+):(?<column>\d+))?\)?$/u

/** The failure site goes last, as is customary in Sentry. */
function framesOf(stack = ''): StackFrame[] {
  const frames: StackFrame[] = []
  for (const text of stack.split('\n')) {
    /* In Chromium the first line is the error text, and it may contain a URL too. */
    const { name, file, line, column } = (!text.includes('Error: ') && FRAME.exec(text)?.groups) || {}
    if (file === undefined) continue
    frames.unshift({ filename: file, function: name || '?', lineno: Number(line), colno: Number(column), in_app: true })
  }
  return frames
}

const stackOf = ({ stack }: Error): { frames: StackFrame[] } => ({ frames: framesOf(stack) })

/** The error with its causes; the original one goes last. */
function chainOf(error: Error): Exception[] {
  const values: Exception[] = []
  for (let link: unknown = error; link instanceof Error && values.length < MAX_CAUSES; link = link.cause) {
    values.unshift({ type: link.name, value: link.message, stacktrace: stackOf(link) })
  }
  return values
}

/* Same as in logger-report.ts, but without truncation; sending will scrub the secrets. */
function titleOf({ tag, message, args }: Line): string {
  const cause = causeAmong(args)
  return `[${tag}] ${message}${typeof cause === 'string' ? `: ${cause}` : ''}`
}

/** Source maps of the files named in the event: each chunk puts its id into a global, keyed by a stack taken inside that chunk. */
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

/* The shape is the final one, to which readable-title.ts brings SDK events. If the catcher is not named,
   the SDK itself names it the same way. */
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

/** `undefined` means there is nothing to send: noise, an expected failure, third-party code. */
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

/** Sends what was noticed, without the SDK. One error arriving by different routes is sent once. */
export function sendPlain({ thrown, event }: Noticed, sender: PlainSender): void {
  if (thrown instanceof Error) {
    if (Reflect.get(thrown, SENT) === true) return
    Reflect.defineProperty(thrown, SENT, { value: true })
  }
  sender.event({ ...event, debug_meta: sourceMapsOf(event) })
}
