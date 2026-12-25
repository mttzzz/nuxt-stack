import type { Event } from '@sentry/core'

/**
 * Issue title for events without an `Error`. The SDK sends them as an exception without a type,
 * marked `synthetic`, and the Sentry server takes the name of the top stack function as the title
 * instead of the text. A third-party console line gets the type `console.<method>`. For `captureMessage`
 * (the logger uses it too) the stack moves to `threads`: the message itself becomes the title,
 * and grouping goes by the same stack. Mutates the event in place.
 */
export function withReadableTitle<T extends Event>(event: T): T {
  const [value] = event.exception?.values ?? []
  if (value === undefined || value.type !== undefined || value.mechanism?.synthetic !== true) return event
  if (event.logger === 'console') {
    value.type = event.level === 'warning' ? 'console.warn' : `console.${event.level ?? 'log'}`
    value.mechanism.synthetic = false
    return event
  }
  if (value.stacktrace?.frames?.length) {
    event.threads = { values: [{ stacktrace: value.stacktrace, crashed: false, current: true }] }
  }
  delete event.exception
  return event
}
