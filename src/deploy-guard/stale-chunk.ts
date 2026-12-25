/* Texts of a chunk LOAD failure. The list is closed: Vite also sends EXECUTION errors of a loaded module to
   the same `vite:preloadError` event, and they can be told apart only by the text. A reload does not fix an
   execution error, which must reach Vue and Sentry.
   No `u` flag: the patterns are embedded as literals into an ES5 script (inline/dead-load.ts). */
export const STALE_CHUNK_PATTERNS: readonly RegExp[] = [
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /is not a valid JavaScript MIME type/i, // Safari: HTML arrived instead of the file
  /Unable to preload CSS/i, // Vite: a chunk's style
]

export function isStaleChunkError(error: unknown): boolean {
  const text = String(error)
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(text))
}

/** URL of the failed file from the error text. Safari does not name it on a 404 or a network drop: `undefined`. */
export function failedChunkUrl(error: unknown): string | undefined {
  return /https?:\/\/[^\s']+/.exec(String(error))?.[0]
}
