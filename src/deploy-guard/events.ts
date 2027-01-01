/* Window events by which the guard reports what it did not fix itself. Names and fields are a contract
   with the reports to Sentry (src/sentry). */

/** A chunk failed to load or the app is not starting, and there will be no reload. */
export const CHUNK_RELOAD_BLOCKED_EVENT = 'app:chunk-reload-blocked'

/** The app did not mount within the allotted visible time. */
export const LOAD_TIMEOUT_EVENT = 'app:load-timeout'

/** A click did not open the page, and a new document won't arrive now either: no connection. The tab stays as it was. */
export const PAGE_UNREACHABLE_EVENT = 'app:page-unreachable'

export interface PageUnreachableDetail {
  /** Open the same page once more. */
  retry: () => void
  /** A new build is out, and the tab was not reloaded onto it: it holds something unsent. */
  isHeld?: boolean
}

/** The chunk is in place or the server did not respond: we leave the working tab alone. */
interface NotStaleDetail {
  reason: 'not-stale'
  error: unknown
  /** Responses to the chunk URL probe, in order: `''` means no response, otherwise the HTTP status (`'200'`, `'404'`, `'200 html'`). */
  probes: string[]
  buildId: string
}

/** The chunk is missing, but there have already been too many reloads within the window. A failed navigation has no probe: `probes: []`. */
interface CircuitBreakerDetail {
  reason: 'circuit-breaker'
  error: unknown
  probes: string[]
  buildId: string
  attempts: number
  windowMs: number
}

/** The chunk is missing, and this page has just been opened by the guard's reload: another one won't help. */
interface CooldownDetail {
  reason: 'cooldown'
  error: unknown
  buildId: string
}

/** A browser without import maps: the app does not start, a screen is shown. */
interface UnsupportedBrowserDetail {
  reason: 'unsupported-browser'
  missing: 'importmap'
}

/** What failed to load: a chunk (dynamic import) or the entry (`<script type="module">`). */
type RetryFailedKind = 'chunk' | 'entry'

/** The page failed to load even after the auto-retry: the «Страница не загрузилась» screen is shown. Once per document; one that the screen
 * opened by itself is silent, its failure has been told. */
interface RetryFailedDetail {
  reason: 'retry-failed'
  kind: RetryFailedKind
  /** `entry` has no error: the script's `error` event does not carry one. */
  error?: unknown
  /** URL of the failed entry script. */
  url?: string
}

export type ChunkReloadBlockedEventDetail =
  | NotStaleDetail
  | CircuitBreakerDetail
  | CooldownDetail
  | UnsupportedBrowserDetail
  | RetryFailedDetail

/** `network`: resources or the document itself did not arrive; `boot`: everything arrived, but the app did not start. */
type LoadTimeoutStage = 'network' | 'boot'

/** An error before mount: the window's `error` or `unhandledrejection`. */
interface LoadTimeoutError {
  /** Up to 200 characters. */
  message: string
  /** `host + pathname:line:column`, if the browser reported them. */
  source?: string
}

export interface LoadTimeoutDetail {
  reason: 'load-timeout'
  /** Threshold of visible waiting (`loadTimeoutMs`). */
  timeoutMs: number
  /** How long the tab was on screen. */
  visibleMs: number
  /** How long it was hidden, frozen or asleep. */
  hiddenMs: number
  /** Since the document was opened, or since the end of the session wait, if any. Previous two: same period. */
  elapsedMs: number
  /** The URL the document was opened with: `sdg-retry` in it shows an auto-retry. */
  url: string
  /** What failed to load, if the failure has already been seen. */
  kind?: RetryFailedKind
  stage: LoadTimeoutStage
  /** `network` only: host of the first hung resource, or the page's host if we are waiting for the document itself. */
  host?: string
  readyState: string
  online: boolean
  /** Up to five hung resources, `host + pathname` without the query: it may contain tokens. */
  pending: string[]
  pendingCount: number
  criticalCount: number
  vueMounted: boolean
  /** `false` with `readyState: 'complete'` means loading was stopped before the entry ran. */
  domContentLoaded: boolean
  /** The first three. */
  errors: LoadTimeoutError[]
}
