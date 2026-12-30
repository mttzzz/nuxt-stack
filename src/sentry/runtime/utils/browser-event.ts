import type { Breadcrumb, Event, Exception, Mechanism } from '@sentry/core'

import { framesOf } from './frames.ts'
import { causeAmong } from './log-call.ts'
import { titleOf } from './logger-report.ts'
import type { Line, Problem } from './outlet.ts'
import { nameOf, plainFields } from './plain-data.ts'
import { isUnwanted } from './unwanted.ts'

/* AN EVENT OF THE TAB, in the shape the Sentry SDK used to give it: the texts, the types and the frames are what a store recognizes an issue by,
   and projects write `additionalIgnorePatterns` against them. Secrets are cut out on sending (../../build/early-beacon.ts). */

/** The only way out of the tab. The script from <head> (../../build/early-beacon.ts) installs it, and only if this document is not silent. */
export interface Sender {
  event: (event: Event) => void
  /** A breadcrumb for the events that come later; its data are plain. */
  note: (breadcrumb: Breadcrumb) => void
  /** The text without secrets. */
  clean: (text: string) => string
}

declare global {
  interface Window {
    __nuxtStackSentry?: Sender
  }
}

export interface EventRules {
  ignoreErrors: readonly (string | RegExp)[]
  documentUrls: ReadonlySet<string>
  clean: Sender['clean']
}

const MAX_CAUSES = 5
const MAX_TEXT = 2000
/* Values in the arguments of one event and of one breadcrumb: an event may carry a hundred of the latter. */
const EVENT_ROOM = 5000
const BREADCRUMB_ROOM = 300
const NETWORK_FAILURE = /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/u

/** Requests that failed: the browser names no address in such an error, and WebKit no place either. */
export const failedRequests = new WeakMap<object, { host: string; stack: string | undefined }>()

/* An error of another frame of the page is no instance of ours. */
const isError = (value: unknown): value is Error =>
  value instanceof Error || Object.prototype.toString.call(value) === '[object Error]'

function exceptionOf(error: Error): Exception {
  const { name, stack } = error
  /* Whatever its type says, it may be anything. */
  const message: unknown = error.message
  const request = failedRequests.get(error)
  let type = name
  let value = 'No error message'
  if (message) value = typeof message === 'string' ? message : nameOf(message)
  if (request && NETWORK_FAILURE.test(value)) value += ` (${request.host})`
  /* One made by hand has no stack in Chromium. */
  if (error instanceof DOMException && !('stack' in error)) {
    type = 'Error'
    value = message ? `${name}: ${value}` : name
  }
  if (value.length > MAX_TEXT) value = `${value.slice(0, MAX_TEXT)}...`
  const frames = framesOf(stack || request?.stack)
  return { type, value, ...(frames.length > 0 && { stacktrace: { frames } }) }
}

/** The error with all it holds: causes, `errors` of an AggregateError. The original one goes last. */
function chainOf(error: Error, mechanism: Mechanism): Exception[] {
  const top = { ...exceptionOf(error), mechanism }
  const values: Exception[] = [top]
  function unfold(parent: Exception, id: number, holder: Error & { errors?: unknown }): void {
    const { cause, errors } = holder
    const isGroup = Array.isArray(errors)
    const held: [string, unknown][] = [['cause', cause]]
    if (isGroup) held.push(...errors.map((item: unknown, index): [string, unknown] => [`errors[${index}]`, item]))
    for (const [source, inner] of held) {
      if (values.length > MAX_CAUSES || !isError(inner)) continue
      parent.mechanism = {
        ...(isGroup && { is_exception_group: true }),
        ...parent.mechanism!,
        exception_id: id,
      }
      const innerId = values.length
      const value: Exception = {
        ...exceptionOf(inner),
        mechanism: { type: 'chained', handled: true, source, exception_id: innerId, parent_id: id },
      }
      values.unshift(value)
      unfold(value, innerId, inner)
    }
  }
  unfold(top, 0, error)
  return values
}

/** Something thrown that is not an error. */
function describeOther(thrown: unknown, mechanism: Mechanism): Pick<Event, 'exception' | 'extra'> {
  const isRejection = mechanism.type.endsWith('rejection')
  const what = isRejection ? 'promise rejection' : 'exception'
  const isEvent = thrown instanceof Event
  const isObject = typeof thrown === 'object' && thrown !== null
  if (!isObject || (!isEvent && Object.prototype.toString.call(thrown) !== '[object Object]')) {
    const isBare = isRejection && !isObject
    const text = String(thrown)
    const value = isBare ? `Non-Error ${what} captured with value: ${text}` : text
    const type = isBare ? 'UnhandledRejection' : 'Error'
    return {
      exception: { values: [{ type, value, mechanism: isBare ? mechanism : { ...mechanism, synthetic: true } }] },
    }
  }
  const extra = { __serialized__: thrown }
  const synthetic = { ...mechanism, synthetic: true }
  const names = Object.keys(thrown)
  /* Without running getters: one that throws would take the event with it. */
  const held = names.map((name): unknown => Object.getOwnPropertyDescriptor(thrown, name)?.value).find(isError)
  if (held) return { extra, exception: { values: [{ ...exceptionOf(held), mechanism: synthetic }] } }
  let type = isRejection ? 'UnhandledRejection' : 'Error'
  let value = `Object captured as ${what} with keys: ${names.toSorted().join(', ') || '[object has no keys]'}`
  if (isEvent) {
    type = thrown.constructor.name
    value =
      thrown instanceof ErrorEvent
        ? `Event \`ErrorEvent\` captured as ${what} with message \`${thrown.message}\``
        : `Event \`${type}\` (type=${thrown.type}) captured as ${what}`
  }
  return { extra, exception: { values: [{ type, value, mechanism: synthetic }] } }
}

function describeLine({ tag, message, site }: Line, title: string, problem: Problem): Event {
  const stacktrace = { frames: framesOf(site.stack) }
  if (tag !== undefined) {
    return { message: title, threads: { values: [{ stacktrace, crashed: false, current: true }] } }
  }
  const { level, mechanism } = problem
  const type = level === 'warning' ? 'console.warn' : 'console.error'
  return { exception: { values: [{ type, value: message, stacktrace, mechanism }] } }
}

function describe(problem: Problem, title: string): Event {
  const { level, mechanism = { type: 'generic', handled: true }, frame, line, contexts } = problem
  /* A worker and a socket reject with the event itself. */
  const thrown: unknown =
    problem.thrown instanceof ErrorEvent ? (problem.thrown.error ?? problem.thrown) : problem.thrown
  const { timeZone: timezone, locale, calendar } = new Intl.DateTimeFormat().resolvedOptions()
  const event: Event = { level, contexts: { ...contexts, culture: { locale, timezone, calendar } } }
  if (isError(thrown)) event.exception = { values: chainOf(thrown, mechanism) }
  else Object.assign(event, line ? describeLine(line, title, problem) : describeOther(thrown, mechanism))
  const top = event.exception?.values?.at(-1)
  if (frame && top) top.stacktrace ??= { frames: [frame] }
  if (!line) return event

  const { tag, message, args } = line
  if (tag === undefined) return { ...event, logger: 'console', extra: { arguments: args } }
  const said = isError(thrown) ? { logger: `[${tag}] ${message}` } : { message }
  return { ...event, tags: { source: tag }, extra: { ...said, args } }
}

/** The title of a logger line: `[tag] text: cause`. */
export function lineTitle({ thrown, line }: Problem, clean: Sender['clean']): string {
  if (line?.tag === undefined) return ''
  const cause = isError(thrown) ? thrown.message : causeAmong(line.args)
  return titleOf(line.tag, line.message, typeof cause === 'string' ? clean(cause) : cause)
}

/** Source maps of the files named in the event: each chunk puts its id into a global, keyed by a stack taken inside that chunk. */
function sourceMapsOf(event: Event): Event['debug_meta'] {
  const text = JSON.stringify([event.exception, event.threads])
  const ids: Record<string, string> = Reflect.get(globalThis, '_sentryDebugIds') ?? {}
  const images = Object.entries(ids).flatMap(([stack, id]) => {
    const file = framesOf(stack).at(-1)?.filename
    return file !== undefined && text.includes(file)
      ? [{ type: 'sourcemap' as const, code_file: file, debug_id: id }]
      : []
  })
  return images.length > 0 ? { images } : undefined
}

/** `undefined` means there is nothing to send: noise, an expected failure, third-party code. */
export function browserEvent(problem: Problem, rules: EventRules): Event | undefined {
  const event = describe(problem, lineTitle(problem, rules.clean))
  const { type, value = event.message ?? '' } = event.exception?.values?.at(-1) ?? {}
  const texts = type === undefined ? [value] : [value, `${type}: ${value}`]
  const isIgnored = rules.ignoreErrors.some((pattern) =>
    texts.some((text) => (typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text))),
  )
  if (isIgnored || isUnwanted(event, problem.thrown, rules.documentUrls)) return undefined
  if (event.extra) event.extra = plainFields(event.extra, EVENT_ROOM)
  return { ...event, debug_meta: sourceMapsOf(event) }
}

/** The data of a breadcrumb. Taken at once: later the values may be others, and they would stay in memory with it. */
export const breadcrumbData = (data: object): Breadcrumb['data'] => plainFields(data, BREADCRUMB_ROOM)
