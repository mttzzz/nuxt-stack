import type { Event } from '@sentry/core'

/* FOREIGN CODE ON THE PAGE: extensions and scripts that the browser injects itself (translation, autofill).
   Such an error can have any text, so the stack decides: not a single frame of our bundle means it is not our
   error. */

/* An extension frame or a frame with no file: Chrome on iOS names the source of an injected script with the string `undefined`. */
const NOT_OURS = /^(?:(?:chrome|moz|safari(?:-web)?)-extension:.*|<anonymous>|undefined|\[native code\])?$/su

/* The same injected script when there is no stack at all: it can be recognized only by the exact text. */
const STACKLESS_INJECTION = 'Error: La'

/** The address without query and hash: this is how WebKit attributes injected script frames to the document. */
export function documentUrl(url: string): string {
  return url.replace(/[?#].*$/su, '')
}

/**
 * `documentUrls` are all the addresses the document has had: navigation inside the SPA changes the address,
 * while frames stay at the one where the script executed.
 * By this time the document no longer has any scripts of our own: they run before the application starts.
 */
export function isForeignCode(event: Event, documentUrls: ReadonlySet<string>): boolean {
  const values = event.exception?.values ?? []
  const frames = values.flatMap((value) => value.stacktrace?.frames ?? [])
  if (frames.length === 0) {
    return values.length > 0 && values.every(({ type, value }) => `${type}: ${value}` === STACKLESS_INJECTION)
  }
  return frames.every(({ filename = '' }) => NOT_OURS.test(filename) || documentUrls.has(documentUrl(filename)))
}
