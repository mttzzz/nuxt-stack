import type { Nuxt } from 'nuxt/schema'

import { toInlineLiteral } from '../deploy-guard/inline/helpers.ts'
import { addInlineScript } from '../inline-scripts/setup.ts'
import { type RoutedPage, sessionlessPages } from './public-pages.ts'

/* THE "WHO IS SIGNED IN" REQUEST ALONG WITH THE HTML. Without it the page waits in turn for: HTML, code,
   session, data. The Better Auth client that the project creates does not know about it: it gets `fetch` from
   the global, and a script in <head> replaces the global before any code runs. */

/* The early response stays valid this long, and we wait this long for a silent server. */
const FRESH_MS = 10_000

/**
 * A script in <head>, ES5 syntax. `skip` is a regexp source: pages with such a `location.pathname` get no
 * request.
 *
 * - Only a successful response that arrived in full is usable. With someone else's failure, the app's first
 *   read would wait five seconds for a retry.
 * - `no-store`: Chromium queues identical requests on its cache, and behind a silent early read the app's own
 *   read would be stuck for up to twenty seconds.
 * - The very first request to Better Auth decides: the same question gets the early response, any other one
 *   cancels it. After sign-in it is no longer correct, and a client with its own headers asks something else.
 * - A `Proxy`, not a function: without a trap it calls the native `fetch` itself. A function would stay in
 *   the stack of every network failure, and Sentry would open new issues for them.
 * - The response age is measured by the clock, not by a timer: during sleep and in the back/forward cache
 *   timers stand still.
 */
export function buildEarlySessionScript({ baseURL, skip }: { baseURL: string; skip: string }): string {
  return String.raw`(function (w) {
  try {
    if (new RegExp(${toInlineLiteral(skip)}, 'i').test(w.location.pathname)) {
      return;
    }
    var auth = w.location.origin + ${toInlineLiteral(`${baseURL}api/auth/`)};
    var send = w.fetch;
    var traps = {};
    var patched = new Proxy(send, traps);
    var sentAt = Date.now();
    var abort = new AbortController();
    setTimeout(function () {
      abort.abort();
    }, ${String(FRESH_MS)});
    var early = send(auth + 'get-session', { cache: 'no-store', credentials: 'include', signal: abort.signal })
      .then(function (response) {
        return response.ok && response.clone().text().then(function () {
          return response;
        });
      })
      .then(null, function () {});
    traps.apply = function (target, self, args) {
      var url = String(args[0]);
      function ask() {
        return target.apply(self, args);
      }
      if (url.indexOf(auth) !== 0) {
        return ask();
      }
      delete traps.apply;
      var isSame = url === auth + 'get-session' && new Headers((args[1] || {}).headers).keys().next().done;
      if (!isSame || Date.now() - sentAt >= ${String(FRESH_MS)}) {
        return ask();
      }
      return early.then(function (response) {
        return response || ask();
      });
    };
    w.fetch = patched;
  } catch (e) {}
})(window);`
}

/** Nothing for the project to do: which pages are open to everyone is known at build time. */
export function setupEarlySession(nuxt: Nuxt): void {
  const { app, experimental } = nuxt.options
  /* Otherwise `access` from `definePageMeta` is not visible at build time. */
  experimental.extraPageMetaExtractionKeys = [...(experimental.extraPageMetaExtractionKeys ?? []), 'access']
  let pages: RoutedPage[] = []
  nuxt.hook('pages:resolved', (resolved) => {
    pages = resolved
  })
  addInlineScript(
    {
      name: 'access-early-session',
      position: 'head',
      /* Pages become known after the modules, while the text is not requested until the server build. */
      get code() {
        const baseURL = app.baseURL.replace(/\/?$/u, '/')
        return buildEarlySessionScript({ baseURL, skip: sessionlessPages(pages, baseURL) })
      },
    },
    nuxt,
  )
}
