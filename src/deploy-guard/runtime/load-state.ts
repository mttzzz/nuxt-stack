/** Document state shared by inline scripts and the client plugin: `window.__sdg`. The script from <head>
 * creates it (inline/dead-load.ts). */
export interface LoadState {
  /**
   * `loading` → `mounted`: from then on the plugin handles failures. `retrying` (the page is leaving for an
   * auto-retry) and `failed` (the screen is shown) are the end of the document: it is still alive, but
   * whatever fails in it is already a consequence, and the guard is silent.
   */
  phase: 'loading' | 'mounted' | 'retrying' | 'failed'
  /**
   * A full navigation has started. At that moment Firefox and Safari abort the old document's loads,
   * and imports fail as on a network failure; reloading in response would cancel the person's navigation.
   * Cleared after 10 s: `beforeunload` also comes from a link to a file, and the document stays.
   */
  leaving: boolean
  /** How many `waitForSession` are waiting for a response right now. A count, not a flag: two may be
   * waiting, and the first response is not yet a response to the second. */
  waiting: number
  /** The document was opened by an auto-retry: a second one in a row will not help. */
  retried: boolean
  /** The URL the document was opened with (with the retry marker, if there was one). */
  openedUrl: string
  /** What failed to load before mounting. */
  failedKind?: 'chunk' | 'entry'
  /** The styles that were late have come or failed. Absent while none is late (inline/late-styles.ts). */
  styled?: Promise<void>
  /** The same URL with the `sdg-retry=<kind>` marker. */
  retryUrl: (url: string, kind: string) => string
}

/** Absent in dev, on the server and with `stack.deployGuard: false`. */
export function loadState(): LoadState | undefined {
  const { __sdg: state } = globalThis as typeof globalThis & { __sdg?: LoadState }
  return state
}
