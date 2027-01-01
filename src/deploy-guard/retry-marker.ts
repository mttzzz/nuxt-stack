/* The auto-retry marker in the document's query. The inline script or the client plugin sets it, and two
   read it: the server returns such a document with assets from its own origin, not from the CDN
   (runtime/server/origin-retry.ts), and the inline script knows the auto-retry is spent and does not do a
   second one. The value is the reason for the retry: retries are counted by it in the gateway logs. */
export const RETRY_MARKER = 'sdg-retry'

/** Whether `location.search` has the marker. Goes into the ES5 script as a literal. */
export const RETRY_MARKER_IN_SEARCH = /[?&]sdg-retry(?:=|&|$)/

/** The reason of a load that «Страница не загрузилась» started by itself. */
export const OWN_TRY = 'back'
export const OWN_TRY_IN_URL = /[?&]sdg-retry=back(?:&|#|$)/
