import { definePlacesGuard } from './guard.ts'
import { findCalls, topLevel } from './source.ts'

/* Globals, not methods: `ctx.fetch(…)` is responsible for its own deadline. */
const REQUEST = /(?<![\w$.#])(?:\$?fetch|ofetch)(?:\.create)?(?:<[^()]*>)?\(/gu
/* `async fetch(request) {` is a method declaration. */
const DECLARED = /^\)\s*(?::[^=;{]*)?\{/u
/* The key, not the word inside a value. */
const TIMEOUT = /(?:^|,)\s*timeout\s*(?=[:,]|$)/u

/**
 * An outgoing request has a deadline, and it covers the response to its end. Bun on its own waits five minutes
 * for a peer that accepted the connection and stays silent, and endlessly for one that sends drop by drop.
 * The gateway will cut the person off with an error sooner, a job will eat its whole budget, and neither
 * a failure nor a log entry will remain.
 *
 * `timeout` in ofetch 1.5 is not a deadline: the timer is cleared as soon as the headers arrive, and a hung
 * body is waited for just the same.
 */
export const fetchDeadlineGuard = definePlacesGuard('Исходящие запросы', 'у каждого есть срок', (project) =>
  project.files('{app,layers,server,shared}/**/*.{ts,vue}').flatMap((file) => {
    const source = project.source(file)
    return findCalls(source, REQUEST).flatMap(({ line, start, close, args: [address = '', second = '{}'] }) => {
      /* With `.create` the options come first. */
      const isClient = address.startsWith('{')
      const options = isClient ? address : second
      /* Options passed in a variable are not visible at the call site. */
      if (!options.startsWith('{') || DECLARED.test(source.bare.slice(close, close + 200))) return []

      const own = topLevel(options)
      if (!source.bare.startsWith('fetch', start) && TIMEOUT.test(own)) {
        return [
          `${file}:${line}: timeout кончается на заголовках, тело ждёт без срока — signal: timeoutSignal(…) из /errors, на сервере AbortSignal.timeout(…), свой на каждый запрос`,
        ]
      }
      /* In the browser the strip reports a silent server, and Nitro calls its own route within the process. */
      const isOutgoing = !isClient && file.startsWith('server/') && !/^["'`]\//u.test(address)
      return isOutgoing && !/\bsignal\b|\.\.\./u.test(own)
        ? [`${file}:${line}: запрос без срока — signal: AbortSignal.timeout(…)`]
        : []
    })
  }),
)
