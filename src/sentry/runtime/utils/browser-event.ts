import type { Breadcrumb, Event, Exception, Mechanism } from '@sentry/core'
import { toRaw } from 'vue'

import { clip } from './clip.ts'
import { framesOf } from './frames.ts'
import { attempt, causeAmong } from './log-call.ts'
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

/** Requests that failed: the browser names no address in such an error, WebKit no place either, and Chromium that of our wrapper (watch.ts).
 *  `site`: an error whose stack starts at the caller. */
export const failedRequests = new WeakMap<object, { host: string; address: string; site: Error }>()

/** Where the request went that is behind an error, its own or that of a cause. */
export const addressBehind = (error: unknown, depth = 0): string | undefined =>
  typeof error === 'object' && error !== null && depth <= MAX_CAUSES
    ? (failedRequests.get(error)?.address ??
      addressBehind(
        attempt(() => Reflect.get(error, 'cause')),
        depth + 1,
      ))
    : undefined

/* An error of another frame of the page is no instance of ours. */
const isError = (value: unknown): value is Error =>
  value instanceof Error || Object.prototype.toString.call(value) === '[object Error]'

function exceptionOf(error: Error, clean: Sender['clean']): Exception {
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
  /* Cleaned before it is clipped: no rule would recognize half a secret. */
  if (value.length > MAX_TEXT) value = `${clip(clean(value), MAX_TEXT)}...`
  const frames = framesOf(request?.site.stack || stack, message)
  return { type, value, ...(frames.length > 0 && { stacktrace: { frames } }) }
}

/** The error with all it holds: causes, `errors` of an AggregateError. The original one goes last. */
function chainOf(error: Error, mechanism: Mechanism, clean: Sender['clean']): Exception[] {
  const top = { ...exceptionOf(error, clean), mechanism }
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
        ...exceptionOf(inner, clean),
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
function describeOther(
  thrown: unknown,
  mechanism: Mechanism,
  clean: Sender['clean'],
): Pick<Event, 'exception' | 'extra'> {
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
  if (held) return { extra, exception: { values: [{ ...exceptionOf(held, clean), mechanism: synthetic }] } }
  let type = isRejection ? 'UnhandledRejection' : 'Error'
  // oxlint-disable-next-line unicorn/no-array-sort -- Chrome before 110 has no `toSorted`, and no newer one comes for Windows 7
  let value = `Object captured as ${what} with keys: ${names.sort().join(', ') || '[object has no keys]'}`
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

function describe(problem: Problem, title: string, clean: Sender['clean']): Event {
  const { level, mechanism = { type: 'generic', handled: true }, frame, line, contexts } = problem
  /* A worker and a socket reject with the event itself. */
  const thrown: unknown =
    problem.thrown instanceof ErrorEvent ? (problem.thrown.error ?? problem.thrown) : problem.thrown
  /* A browser may have no `Intl` or a broken one. */
  const culture = attempt(() => {
    const { timeZone: timezone, locale, calendar } = new Intl.DateTimeFormat().resolvedOptions()
    return { locale, timezone, calendar }
  })
  const event: Event = { level, contexts: { ...contexts, culture } }
  if (isError(thrown)) event.exception = { values: chainOf(thrown, mechanism, clean) }
  else Object.assign(event, line ? describeLine(line, title, problem) : describeOther(thrown, mechanism, clean))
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
  const cause = isError(thrown) ? thrown.message : causeAmong(line.args, toRaw)
  return titleOf(line.tag, line.message, typeof cause === 'string' ? clean(cause) : cause)
}

/** `undefined` means there is nothing to send: noise, an expected failure, third-party code. */
export function browserEvent(problem: Problem, rules: EventRules): Event | undefined {
  const event = describe(problem, lineTitle(problem, rules.clean), rules.clean)
  const { type, value = event.message ?? '' } = event.exception?.values?.at(-1) ?? {}
  const texts = type === undefined ? [value] : [value, `${type}: ${value}`]
  const isIgnored = rules.ignoreErrors.some((pattern) =>
    texts.some((text) => (typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text))),
  )
  if (isIgnored || isUnwanted(event, problem.thrown, rules.documentUrls)) return undefined
  if (event.extra) event.extra = plainFields(event.extra, EVENT_ROOM)
  return event
}

const textIn = (from: unknown, name: string): string | undefined =>
  attempt(() => {
    const text: unknown = Reflect.get(Object(from), name)
    return typeof text === 'string' && text ? text : undefined
  })

/** An event about what the reporter has failed on: texts alone, each read apart, and by none of the code above. */
export function bareEvent({ level, thrown, line }: Problem, failure: unknown): Event {
  const said = line && (line.tag === undefined ? line.message : `[${line.tag}] ${line.message}`)
  const value = textIn(thrown, 'message') ?? said ?? attempt(() => String(thrown)) ?? 'No error message'
  const mechanism: Mechanism = { type: 'generic', handled: true, synthetic: true }
  return {
    level,
    exception: { values: [{ type: textIn(thrown, 'name') ?? 'Error', value, mechanism }] },
    extra: {
      said,
      reporter: [textIn(failure, 'name'), textIn(failure, 'message'), textIn(failure, 'stack')].join('\n'),
    },
  }
}

/** The data of a breadcrumb. Taken at once: later the values may be others, and they would stay in memory with it. */
export const breadcrumbData = (data: object): Breadcrumb['data'] => plainFields(data, BREADCRUMB_ROOM)
