import { STALE_CHUNK_PATTERNS } from '../deploy-guard/stale-chunk.ts'

/* Browser noise that can't be fixed in the application. The patterns are matched against the message text,
   the exception value and `Type: value`. */

const FRAMEWORK_NOISE: readonly RegExp[] = [
  /* Interrupted page transition: Nuxt doesn't catch the `startViewTransition()` promise. */
  /Transition was aborted/u,
  /Transition was skipped/u,
  /skipTransition\(\) was called/u,
  /View transition update callback timed out/u,
  /document visibility state/u,
  /Skipped ViewTransition/iu,
  /* The build manifest failed to download: tab in the background, network change, old build after a rollout.
     Nuxt will retry by itself. Other NUXT_E500x codes are real breakages, we don't mute them. */
  /\/_nuxt\/builds\/(?:meta\/[\w-]+|latest)\.json/iu,
  /^\[NUXT_E5002\]$/u,
  /* A bare code with no reason following a startup error. The `app:error` hook sends the error itself, with a stack. */
  /^\[NUXT_E1005\]$/u,
  /* The same said of a crawler: it keeps the server's HTML in place of the error page. */
  /^\[NUXT_E1012\]$/u,
  /* A password manager or a translator has touched the ready-made HTML before the app started. Vue rebuilds the place, and a mismatch of the
     project's own shows in a test. */
  /^Hydration completed but contains mismatches\.$/u,
  /* @nuxt/icon couldn't reach the public icon CDN: the icon is just not drawn. */
  /\[Icon\] (?:failed to load|loading) icon/u,
  /* Storage and cookies are forbidden by the environment itself (Safari in private mode,
     a browser inside a messenger), and framework code touches them. */
  /^(?:SecurityError: )?The operation is insecure\.?$/u,
  /Failed to read the '(?:session|local)Storage' property from 'Window': Access is denied for this document/u,
  /* Of a script from another site the browser tells nothing else, and of an observer nothing is to be done. */
  /^(?:Javascript error: )?Script error\.?(?: on line 0)?$/u,
  /^ResizeObserver loop completed with undelivered notifications\.$/u,
  /* Injected scripts and in-app browsers: the list of the Sentry SDK. */
  /Object Not Found Matching Id:\d+, MethodName:simulateEvent/u,
  /Java exception was raised during method invocation$/u,
  /Java object is gone$/u,
  /Can't find variable: (?:gmo$|_AutofillCallbackHandler)/u,
  /can't redefine non-configurable property "solana"/u,
  /^Cannot redefine property: googletag$/u,
  /vv\(\)\.getRestrictions is not a function/u,
  /^undefined is not an object \(evaluating 'a\.[A-Z]'\)$/u,
  /* A normal request abort without a reason. Foreign code that wrapped fetch makes it unhandled: an extension or antivirus. */
  /^AbortError: signal is aborted without reason$/u,
]

/* The event appends the ` (host)` tail to the value itself.
   Text with anything else after «Failed to fetch» is a different error, we do not suppress it. */
const NETWORK_NOISE: readonly RegExp[] = [
  /^(?:TypeError: )?Failed to fetch(?: \([^()\s]+\))?$/u,
  /^(?:TypeError: )?Load failed(?: \([^()\s]+\))?$/u,
  /NetworkError when attempting to fetch resource/u,
  /* The same network failure via `$fetch`. An expired timeout and an abort look like this too,
     but with different text: the app decides on those. */
  /^(?:FetchError: )?\[[A-Z]+\] "[^"]*": <no response> (?:Failed to fetch|Load failed)/u,
  /^Page not found: /u,
]

/** What the browser does not report. */
export function buildIgnoreErrors(
  ignoreNetworkErrors: boolean,
  additional: readonly (string | RegExp)[],
): (string | RegExp)[] {
  return [
    ...FRAMEWORK_NOISE,
    /* Chunk load failures are handled by deploy guard: it reloads the tab and reports a failure through window events (events.ts). */
    ...STALE_CHUNK_PATTERNS,
    ...(ignoreNetworkErrors ? NETWORK_NOISE : []),
    ...additional,
  ]
}
