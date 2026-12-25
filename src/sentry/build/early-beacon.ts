import { CHUNK_RELOAD_BLOCKED_EVENT, LOAD_TIMEOUT_EVENT } from '../../deploy-guard/events.ts'
import { LOCAL_HOSTS } from '../local-hosts.ts'
import { BROWSER_RULES, SECRET_QUERY } from '../privacy.ts'
import { BLOCKED_CHUNK_TITLES } from '../runtime/utils/chunk-report.ts'

/* РАННИЙ ОТЧЁТ — inline-скрипт в <head>, который сам, без SDK, шлёт конверт в туннель. Нужен для исходов, при которых приложение не
   поднялось и клиентский Sentry молчит: браузер без import maps, страница не загрузилась и после автоповтора, приложение не смонтировалось
   за отведённое время. Каждый из трёх guard сообщает один раз за документ. Об упавшем чанке работающей вкладки скрипт говорит, только пока
   нет SDK: дальше — runtime/utils/chunk-report.ts.

   Ту же отправку берёт приложение для ошибок, которые случились раньше, чем пришёл SDK (runtime/plugin.client.ts): `__nuxtStackSentry`.
   Нет её — документ молчит (тестовый стенд, отключённый маршрут) или SDK уже на месте.

   Строки длиннее 5000 знаков обрезаются: конверт тяжелее 64 КБ браузер не отправил бы вовсе. The same 64 KB are the limit for all background
   requests in flight together, beacons and `keepalive` alike; what does not fit goes as a usual request, which an open tab finishes.

   Текст скрипта — ES5: он исполняется в самых старых браузерах, а сборщик его не трогает. Fingerprint, теги и заголовки менять нельзя
   без нужды: по ним Sentry узнаёт уже заведённые issue. */

export interface EarlyBeaconOptions {
  dsn: string
  tunnelEndpoint: string
  release: string | undefined
  /** Источники регулярок по `location.pathname`: документ на таком пути отчётов не шлёт. */
  disabledRoutes: readonly string[]
  version: string
}

/* `<` не даёт строке закрыть тег, U+2028 и U+2029 внутри строки ES5 — синтаксическая ошибка. */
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
    sdk: { name: 'nuxt-stack.early-beacon', version },
    /* Поля отчёта watchdog'а, по которым ищут: они уходят ещё и тегами. */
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
  if (c.localHosts.indexOf(loc.hostname) !== -1 || c.disabledRoutes.some(matches)) {
    return;
  }
  function cut(text, max) {
    return text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
  }
  function clean(key, value) {
    return typeof value !== 'string' ? value : cut(rules.reduce(function (text, rule) {
      return text.replace(rule[0], rule[1]);
    }, value), 5000);
  }
  function newId() {
    var bytes = w.crypto.getRandomValues(new Uint8Array(16));
    var id = '';
    for (var i = 0; i < 16; i++) {
      id += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return id;
  }
  function deliver(body, keepalive) {
    return nativeFetch.call(w, c.tunnelEndpoint, { method: 'POST', body: body, keepalive: keepalive });
  }
  function post(type, item) {
    var sent = false;
    var body =
      JSON.stringify({ event_id: item.event_id, sent_at: new Date().toISOString(), dsn: c.dsn }) +
      '\n{"type":"' + type + '"}\n' +
      JSON.stringify(item, clean);
    try {
      sent = w.navigator.sendBeacon(c.tunnelEndpoint, body);
    } catch (e) {}
    if (!sent) {
      deliver(body, true).then(null, function () {
        return deliver(body, false);
      }).then(null, function () {});
    }
  }
  function send(event) {
    event.event_id = newId();
    event.timestamp = event.timestamp || Date.now() / 1000;
    event.platform = 'javascript';
    event.environment = 'production';
    event.release = c.release;
    event.request = {
      url: event.request ? event.request.url : loc.href,
      headers: { 'User-Agent': w.navigator.userAgent }
    };
    event.sdk = c.sdk;
    post('event', event);
  }
  w.__nuxtStackSentry = {
    event: send,
    session: function (session) {
      session.sid = newId();
      session.init = true;
      session.started = session.timestamp = new Date().toISOString();
      session.attrs = { release: c.release, environment: 'production', user_agent: w.navigator.userAgent };
      post('session', session);
    },
    fetch: nativeFetch
  };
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
    } else if (!title || reported[d.reason] || !w.__nuxtStackSentry) {
      return;
    }
    reported[d.reason] = true;
    for (var key in d) {
      chunk[key] = d[key];
    }
    if (error) {
      chunk.error = { name: error.name, message: error.message || String(error), stack: error.stack };
      tags['chunk.error'] = cut(chunk.error.message.replace(/\s+/g, ' '), 200);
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
