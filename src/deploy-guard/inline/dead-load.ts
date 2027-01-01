import { CHUNK_RELOAD_BLOCKED_EVENT } from '../events.ts'
import { OWN_TRY, OWN_TRY_IN_URL, RETRY_MARKER, RETRY_MARKER_IN_SEARCH } from '../retry-marker.ts'
import { STALE_CHUNK_PATTERNS } from '../stale-chunk.ts'
import type { DeployGuardOptions } from '../types.ts'
import { EMIT_HELPER, screenHelpers, toInlineLiteral } from './helpers.ts'
import type { ScreenWords } from './words.ts'

/** Between two loads of the page that did not open. */
const TRY_PAUSE_MS = 15_000
const PROBE_TIMEOUT_MS = 5000
const TRIED_AT_KEY = 'sdg:tried-at'

/* The page failed to load: a chunk or the entry failed BEFORE mounting. The Nuxt router starts the first navigation before any plugins,
   so only a script from <head> can catch such a failure: without it one lost packet means a dead tab with an English 500 page.

   - The first failure triggers an auto-retry with the `sdg-retry` marker, a repeated one shows a screen with a button and sends the
     `retry-failed` event. The marker is removed from the address immediately: the router and F5 don't see it, and the document state
     remembers that "the auto-retry is spent".
   - Loading was stopped ("Stop", `window.stop()`, the browser) before the entry ran: `readyState` is `complete`, but `DOMContentLoaded`
     never fired and never will, and there are no errors. Retry when the tab BECOMES visible: on a visible one the person may have pressed
     "Stop" themselves. Safari doesn't even change `readyState` — there only the watchdog (load-watchdog.ts) reports such a page.
   - Someone else's failure is not ours. The page was opened again while the previous one was still loading: Safari aborts its imports when
     `window` is already the new window, and the event arrives here. It is recognized by having been created in another window.
   - A document that is leaving is not touched (`leaving`, see load-state.ts). Navigation also aborts loading, and without this mark it is
     indistinguishable from a stopped one. Safari on iOS doesn't send `beforeunload`, and there the document learns it is being left on
     `pagehide` — when the new site has already responded. A chunk that fails on its own exactly in this interval will send the person back
     to the previous link: a rarity we build nothing for.

   The screen tries again by itself (`tryAgain`) when the network is back or the tab is on the screen again.
   - Only such an event starts it, so a page that fails at once after every load stands still. `pageshow` counts after the back-forward cache
     alone: every load ends with one. An event within the pause waits for its end.
   - The server is asked first. A load that gets no document leaves the browser's own error page in place of the screen, and there nothing
     tries again. While the server is silent it is asked once a pause, without touching the page.
   - The pause is kept in `sessionStorage`. A document opened by such a try that finds no trace of it there has no memory at all: it was the
     only one.
   - That document does not report: it is the failure already reported. */
export function buildDeadLoadScript(options: {
  theme: DeployGuardOptions['theme']
  buildAssetsDir: string
  words: ScreenWords<'deadLoad'>
}): string {
  const { choice, say } = options.words
  return String.raw`(function () {${EMIT_HELPER}${screenHelpers(options.theme)}${choice}
  var STALE_CHUNK = [${STALE_CHUNK_PATTERNS.join(', ')}];
  var ASSETS_DIR = ${toInlineLiteral(options.buildAssetsDir)};
  var state = (window.__sdg = {
    phase: 'loading',
    leaving: false,
    waiting: 0,
    retried: ${String(RETRY_MARKER_IN_SEARCH)}.test(location.search),
    openedUrl: location.href,
    retryUrl: retryUrl
  });
  var parsed = false;
  var stopped = false;
  var canTry = false;
  var triedAt = 0;
  var timer;

  function retryUrl(url, kind) {
    var hashAt = url.indexOf('#');
    var hash = hashAt < 0 ? '' : url.slice(hashAt);
    var parts = (hashAt < 0 ? url : url.slice(0, hashAt)).split('?');
    var query = parts.slice(1).join('?').split('&').filter(function (pair) {
      return pair && pair.split('=')[0] !== '${RETRY_MARKER}';
    });
    if (kind) {
      query.push('${RETRY_MARKER}=' + kind);
    }
    return parts[0] + (query.length ? '?' + query.join('&') : '') + hash;
  }

  function retry(kind) {
    state.phase = 'retrying';
    location.replace(retryUrl(location.href, kind));
    var screen = openScreen('data-sdg-dead-load');
    screen.root.setAttribute('data-sdg-state', 'loading');
    screen.root.setAttribute('role', 'status');
    add(screen.card, 'p', 'margin:0;font-size:18px;font-weight:600;text-align:center', ${say.loading});
  }

  function load(kind) {
    leave();
    try {
      sessionStorage.setItem('${TRIED_AT_KEY}', Date.now());
    } catch (e) {}
    location.replace(retryUrl(location.href, kind));
  }

  function tryAgain() {
    clearTimeout(timer);
    if (!canTry || !navigator.onLine || document.visibilityState !== 'visible') {
      return;
    }
    var wait = triedAt + ${String(TRY_PAUSE_MS)} - Date.now();
    if (wait > 0 && wait <= ${String(TRY_PAUSE_MS)}) {
      timer = setTimeout(tryAgain, wait);
      return;
    }
    triedAt = Date.now();
    var request = new XMLHttpRequest();
    request.open('HEAD', location.href);
    request.timeout = ${String(PROBE_TIMEOUT_MS)};
    request.onloadend = function () {
      if (request.status && request.status < 500 && !state.leaving) {
        load('${OWN_TRY}');
      } else {
        tryAgain();
      }
    };
    request.send();
  }

  function fail(kind, error, url) {
    if (state.phase !== 'loading') {
      return;
    }
    state.failedKind = kind;
    if (state.leaving) {
      return;
    }
    if (!state.retried) {
      retry(kind);
      return;
    }
    state.phase = 'failed';
    var screen = openScreen('data-sdg-dead-load', ${say.failed});
    screen.root.setAttribute('data-sdg-state', 'failed');
    addText(screen, ${say.check});
    addButton(screen, ${say.reload}, function () {
      load(kind);
    }).focus();
    try {
      triedAt = +sessionStorage.getItem('${TRIED_AT_KEY}');
    } catch (e) {}
    var again = ${String(OWN_TRY_IN_URL)}.test(state.openedUrl);
    canTry = triedAt > 0 || !again;
    if (again) {
      return;
    }
    var detail = { reason: 'retry-failed', kind: kind };
    if (error) {
      detail.error = error;
    }
    if (url) {
      detail.url = url;
    }
    emit('${CHUNK_RELOAD_BLOCKED_EVENT}', detail);
  }

  function comeBack() {
    tryAgain();
    var visible = document.visibilityState === 'visible';
    if (stopped && visible && state.phase === 'loading' && !state.leaving && !state.retried) {
      retry('stopped');
    }
  }

  function leave() {
    state.leaving = true;
    setTimeout(function () {
      state.leaving = false;
    }, 10000);
  }

  if (state.retried) {
    try {
      history.replaceState(history.state, '', retryUrl(location.href));
    } catch (e) {}
  }

  window.addEventListener('vite:preloadError', function (event) {
    if (!(event instanceof Event)) {
      return;
    }
    var text = String(event.payload);
    for (var i = 0; i < STALE_CHUNK.length; i++) {
      if (STALE_CHUNK[i].test(text)) {
        fail('chunk', event.payload);
        return;
      }
    }
  });
  window.addEventListener(
    'error',
    function (event) {
      var node = event.target;
      if (node.tagName === 'SCRIPT' && node.type === 'module' && node.src.indexOf(ASSETS_DIR) > 0) {
        fail('entry', null, node.src);
      }
    },
    true
  );
  window.addEventListener('beforeunload', leave);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) {
      state.leaving = false;
      comeBack();
    }
  });
  document.addEventListener('DOMContentLoaded', function () {
    parsed = true;
  });
  document.addEventListener('readystatechange', function () {
    if (document.readyState === 'complete' && !parsed && !state.leaving) {
      stopped = true;
    }
  });
  document.addEventListener('visibilitychange', comeBack);
  window.addEventListener('online', tryAgain);
})();`
}
