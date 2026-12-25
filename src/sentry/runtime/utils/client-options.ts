import {
  browserSessionIntegration,
  captureConsoleIntegration,
  type init,
  makeFetchTransport,
  vueIntegration,
} from '@sentry/vue'

import { cleanBrowserEvent } from '../../privacy.ts'
import { DATA_COLLECTION } from './data-collection.ts'
import { withReadableTitle } from './readable-title.ts'
import { isUnwanted } from './unwanted.ts'

type ClientOptions = NonNullable<Parameters<typeof init>[0]>

/* Options of the browser `Sentry.init`. No tracing and no replay: their code does not get into the build. */
export function buildClientSentryOptions({
  documentUrls,
  isMarked,
  nativeFetch,
  ...identity
}: Pick<ClientOptions, 'app' | 'dsn' | 'release' | 'tunnel' | 'ignoreErrors'> & {
  documentUrls: () => ReadonlySet<string>
  /** The Release Health mark from this page has already been sent. */
  isMarked: boolean
  nativeFetch: typeof fetch
}): ClientOptions {
  /* Nobody needs the response, but it must be read to the end: Chromium counts an unread one with `no-store` as a request in flight, all such
     requests with `keepalive` are allowed 64 KB per page, and it would reject the following events. */
  async function send(...request: Parameters<typeof fetch>): Promise<Response> {
    const response = await nativeFetch(...request)
    await response.arrayBuffer()
    return response
  }
  return {
    ...identity,
    transport: (options) => makeFetchTransport(options, Object.assign(send, nativeFetch)),
    dataCollection: DATA_COLLECTION,
    attachStacktrace: true,
    normalizeDepth: 8,
    maxValueLength: 2000,
    /* The request host goes only into the event. By default the SDK appends it to the text of the error itself, and code that recognizes
       a network failure by the native «Failed to fetch» stops recognizing it. */
    enhanceFetchErrorMessages: 'report-only',
    integrations: [
      vueIntegration({ app: identity.app, attachErrorHandler: false }),
      captureConsoleIntegration({ levels: ['warn', 'error'] }),
      /* Off: it wraps timers and event handlers. A handler set before the SDK arrived and set again after would be another one for the browser and run
         twice; a foreign script's timer would get a frame of our bundle and pass for our code. The SDK sees what they throw anyway, as a window event.
         An empty integration of the same name replaces the default one. */
      { name: 'BrowserApiErrors' },
      /* One Release Health mark per page load. With `route` it would be sent on every address change, including each letter typed in
         search, and would take a noticeable share of requests to the server. */
      isMarked ? { name: 'BrowserSession' } : browserSessionIntegration({ lifecycle: 'page' }),
    ],
    beforeSend: (event, { originalException }) =>
      isUnwanted(event, originalException, documentUrls()) ? null : cleanBrowserEvent(withReadableTitle(event)),
  }
}
