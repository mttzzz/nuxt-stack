import { CHUNK_RELOAD_BLOCKED_EVENT, LOAD_TIMEOUT_EVENT } from '../../deploy-guard/events.ts'
import { LOCAL_HOSTS } from '../local-hosts.ts'
import { BROWSER_RULES, SECRET_NAME, SECRET_QUERY } from '../privacy.ts'

/* THE ONLY WAY OUT OF THE TAB: an inline script in <head> that cuts the secrets out of an event and sends it to
   the tunnel. It is inline for the outcomes where the application did not start: a browser without import maps, a
   page that failed to load even after the automatic retry, an application that did not mount within the allotted
   time. Each of the three guards reports once per document. So does the script about a failed chunk of a running
   tab, once per reason.

   The application (runtime/plugin.client.ts) sends through it too and leaves here the breadcrumbs for every event:
   `__nuxtStackSentry`. If it is absent, the document is silent: test stand, disabled route, a robot.

   Strings longer than 5000 characters are truncated. All requests in
   flight that outlive the page (`keepalive`) get 64 KB together, and the browser refuses the rest; so what does not
   fit goes as a usual request, which an open tab finishes. Nothing is sent twice: only what failed without a network
   waits for it.

   The script text is ES5: it runs in the oldest browsers, and the bundler does not touch it.
   Do not change the fingerprint, tags and titles unless necessary: Sentry uses them to recognize
   issues already created. */

/* Of any hour: a loop that throws a new text every time must not flood the store, nor take the place of what breaks later. */
const MAX_EVENTS = 100
const HOUR_MS = 3_600_000
const MAX_BREADCRUMBS = 100
/* A store refuses an event over a megabyte: one that is longer goes without what was only of help. */
const MAX_LENGTH = 500_000

const BLOCKED_CHUNK_TITLES = {
  'circuit-breaker': 'Чанк не загрузился, перезагрузки исчерпаны',
  cooldown: 'Чанк не загрузился сразу после перезагрузки',
}

export interface EarlyBeaconOptions {
  dsn: string
  tunnelEndpoint: string
  release: string | undefined
  /** Regexp sources matched against `location.pathname`: a document on such a path sends no reports. */
  disabledRoutes: readonly string[]
  version: string
}

/* `<` is escaped so that a string cannot close the tag; U+2028 and U+2029 inside an ES5 string are a syntax error. */
function toInlineLiteral(value: unknown): string {
  return JSON.stringify(value).replaceAll(
    /[<\u2028\u2029]/gu,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  )
}

export function buildEarlyBeaconScript({ version, ...options }: EarlyBeaconOptions): string {
  const config = {
    ...options,
    localHosts: LOCAL_HOSTS,
    /* A server of Google opens the page a person listens to in Chrome on Android, without their session and with a renderer that refuses
       service workers. `navigator.webdriver` is no such sign: tests of a project look at what a driven browser reports. */
    robot: 'Google-Read-Aloud',
    /* `nuxt-stack compare` and `check:live` read the version of a live site from here. */
    sdk: { name: 'nuxt-stack.early-beacon', version },
    /* Watchdog report fields that are searched by: they are also sent as tags. */
    loadTags: [
      'timeoutMs',
      'visibleMs',
      'hiddenMs',
      'elapsedMs',
      'kind',
      'stage',
      'host',
      'readyState',
      'online',
      'vueMounted',
      'domContentLoaded',
      'pendingCount',
    ],
    chunkTitles: {
      ...BLOCKED_CHUNK_TITLES,
      'unsupported-browser': 'Браузер без import maps',
      'retry-failed': 'Страница не загрузилась и после перезагрузки',
    },
    loadTitle: ['Приложение не загрузилось за ', ' с: не пришли ресурсы (', ' с: сбой при старте'],
  }
  return String.raw`(function (w) {
  var c = ${toInlineLiteral(config)};
  var rules = [${[...BROWSER_RULES, SECRET_QUERY].map(([pattern, replacement]) => `[${String(pattern)}, '${replacement}']`).join(', ')}];
  var loc = w.location;
  var reported = {};
  var nativeFetch = w.fetch;
  function matches(source) {
    return new RegExp(source).test(loc.pathname);
  }
  if (
    c.localHosts.indexOf(loc.hostname) !== -1 ||
    c.disabledRoutes.some(matches) ||
    w.navigator.userAgent.indexOf(c.robot) !== -1
  ) {
    return;
  }
  var secret = /${SECRET_NAME}$/i;
  var crumbs = [];
  var sent = [];
  var silentUntil = 0;
  var load = 0;
  var flights = 0;
  function cut(text, max) {
    return text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
  }
  function clean(text) {
    return rules.reduce(function (rest, rule) {
      return rest.replace(rule[0], rule[1]);
    }, text);
  }
  function cleanField(name, value) {
    var isSecret = secret.test(name);
    if (typeof value === 'string') return isSecret && value ? '[Filtered]' : cut(clean(value), 5000);
    if (isSecret && typeof value === 'number' && /^\d{4,}$/.test(value)) return '[Filtered]';
    if (Array.isArray(value)) {
      return isSecret ? value.map(function (item) { return cleanField(name, item); }) : value;
    }
    if (!value || typeof value !== 'object') return value;
    var copy = {};
    Object.keys(value).forEach(function (key) {
      copy[clean(key)] = value[key];
    });
    return copy;
  }
  function newId() {
    var bytes = w.crypto.getRandomValues(new Uint8Array(16));
    var id = '';
    for (var i = 0; i < 16; i++) {
      id += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return id;
  }
  function post(body) {
    var size = new w.Blob([body]).size;
    load += size;
    flights += 1;
    function land() {
      load -= size;
      flights -= 1;
    }
    nativeFetch.call(w, c.tunnelEndpoint, {
      method: 'POST',
      body: body,
      keepalive: load < 6e4 && flights < 15
    }).then(function (response) {
      var pause = response.headers.get('Retry-After') * 1000;
      if (pause) silentUntil = Date.now() + pause;
      /* Read to the end: Chromium counts an unread response as a request in flight. */
      return response.text();
    }).then(land, function () {
      land();
      if (w.navigator.onLine !== false) return;
      w.addEventListener('online', function again() {
        w.removeEventListener('online', again);
        post(body);
      });
    });
  }
  function note(crumb) {
    crumb.timestamp = Date.now() / 1000;
    crumbs.push(crumb);
    if (crumbs.length > ${MAX_BREADCRUMBS}) crumbs.shift();
  }
  function send(event) {
    var now = Date.now();
    while (sent[0] <= now - ${HOUR_MS}) sent.shift();
    if (sent.length === ${MAX_EVENTS} || now < silentUntil) return;
    sent.push(now);
    event.event_id = newId();
    event.timestamp = now / 1000;
    event.platform = 'javascript';
    event.environment = 'production';
    event.release = c.release;
    event.request = { url: loc.href, headers: { 'User-Agent': w.navigator.userAgent } };
    if (w.document.referrer) event.request.headers.Referer = w.document.referrer;
    event.breadcrumbs = crumbs;
    event.sdk = c.sdk;
    var item = JSON.stringify(event, cleanField);
    if (item.length > ${MAX_LENGTH}) {
      delete event.extra;
      delete event.breadcrumbs;
      item = JSON.stringify(event, cleanField);
    }
    post(
      JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn: c.dsn }) +
        '\n{"type":"event"}\n' +
        item
    );
    var top = event.exception && event.exception.values.slice(-1)[0];
    note({
      category: 'sentry.event',
      event_id: event.event_id,
      level: event.level,
      message: top ? top.type + ': ' + top.value : event.message
    });
  }
  w.__nuxtStackSentry = { event: send, note: note, clean: clean };
  w.addEventListener('${CHUNK_RELOAD_BLOCKED_EVENT}', function (e) {
    var d = e.detail;
    var error = d.error;
    var title = c.chunkTitles[d.reason];
    var tags = { 'chunk.reason': d.reason };
    var chunk = {};
    var fingerprint = ['chunk-reload-blocked', d.reason];
    if (d.reason === 'unsupported-browser') {
      tags['chunk.missing'] = d.missing;
    } else if (d.reason === 'retry-failed') {
      tags['chunk.kind'] = d.kind;
      fingerprint.push(d.kind);
    } else if (reported[d.reason]) {
      return;
    }
    reported[d.reason] = true;
    for (var key in d) {
      chunk[key] = d[key];
    }
    if (error) {
      chunk.error = { name: error.name, message: error.message || String(error), stack: error.stack };
      tags['chunk.error'] = cut(clean(chunk.error.message.replace(/\s+/g, ' ')), 200);
    }
    if (d.reason === 'not-stale') {
      /* The tab works: not an issue, but context for later events. */
      note({
        category: 'chunk-reload',
        level: 'warning',
        message: 'Чанк не загрузился, вкладку не трогаем',
        data: { error: tags['chunk.error'], probes: d.probes, buildId: d.buildId }
      });
      return;
    }
    send({
      message: title,
      level: d.reason === 'unsupported-browser' ? 'warning' : 'error',
      fingerprint: fingerprint,
      tags: tags,
      contexts: { chunk: chunk }
    });
  });
  w.addEventListener('${LOAD_TIMEOUT_EVENT}', function (e) {
    var d = e.detail;
    var tags = {};
    c.loadTags.forEach(function (key) {
      if (d[key] !== undefined) {
        tags['load.' + key] = String(d[key]);
      }
    });
    send({
      message:
        c.loadTitle[0] +
        Math.round(d.timeoutMs / 1000) +
        (d.host ? c.loadTitle[1] + d.host + ')' : c.loadTitle[2]),
      level: 'error',
      fingerprint: d.host ? ['app-load-timeout', 'network', d.host] : ['app-load-timeout', 'boot'],
      tags: tags,
      contexts: { load: d }
    });
  });
})(window);`
}
