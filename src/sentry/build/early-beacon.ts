import { CHUNK_RELOAD_BLOCKED_EVENT, LOAD_TIMEOUT_EVENT } from '../../deploy-guard/events.ts'
import { LOCAL_HOSTS } from '../local-hosts.ts'
import { BROWSER_RULES } from '../privacy.ts'

/* РАННИЙ ОТЧЁТ — inline-скрипт в <head>, который сам, без SDK, шлёт конверт в туннель. Нужен для исходов, при которых приложение не
   поднялось и клиентский Sentry молчит: браузер без import maps, страница не загрузилась и после автоповтора, приложение не смонтировалось
   за отведённое время. Остальные исходы deploy guard шлёт клиентский плагин (runtime/utils/chunk-report.ts). Каждый из трёх guard сообщает
   один раз за документ.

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
    text: {
      unsupportedBrowser: 'Браузер без import maps',
      retryFailed: 'Страница не загрузилась и после перезагрузки',
      loadTimeout: 'Приложение не загрузилось за ',
      network: ' с: не пришли ресурсы (',
      boot: ' с: сбой при старте',
    },
  }
  return String.raw`(function (w) {
  var c = ${toInlineLiteral(config)};
  var rules = [${BROWSER_RULES.map(([pattern, replacement]) => `[${String(pattern)}, '${replacement}']`).join(', ')}];
  var loc = w.location;
  function matches(source) {
    return new RegExp(source).test(loc.pathname);
  }
  if (c.localHosts.indexOf(loc.hostname) !== -1 || c.disabledRoutes.some(matches)) {
    return;
  }
  function clean(key, value) {
    return typeof value !== 'string' ? value : rules.reduce(function (text, rule) {
      return text.replace(rule[0], rule[1]);
    }, value);
  }
  function send(event) {
    var bytes = w.crypto.getRandomValues(new Uint8Array(16));
    var id = '';
    var sent = false;
    for (var i = 0; i < 16; i++) {
      id += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    event.event_id = id;
    event.timestamp = Date.now() / 1000;
    event.platform = 'javascript';
    event.environment = 'production';
    event.release = c.release;
    event.request = { url: loc.href, headers: { 'User-Agent': w.navigator.userAgent } };
    event.sdk = c.sdk;
    var body =
      JSON.stringify({ event_id: id, sent_at: new Date().toISOString(), dsn: c.dsn }) +
      '\n{"type":"event"}\n' +
      JSON.stringify(event, clean);
    try {
      sent = w.navigator.sendBeacon(c.tunnelEndpoint, body);
    } catch (e) {}
    if (!sent) {
      w.fetch(c.tunnelEndpoint, { method: 'POST', body: body, keepalive: true }).then(null, function () {});
    }
  }
  w.addEventListener('${CHUNK_RELOAD_BLOCKED_EVENT}', function (e) {
    var d = e.detail;
    var error = d.error;
    var tags = { 'chunk.reason': d.reason };
    var chunk = { reason: d.reason, kind: d.kind, url: d.url };
    var fingerprint = ['chunk-reload-blocked', d.reason];
    if (d.reason === 'unsupported-browser') {
      tags['chunk.missing'] = d.missing;
    } else if (d.reason === 'retry-failed') {
      tags['chunk.kind'] = d.kind;
      fingerprint.push(d.kind);
    } else {
      return;
    }
    if (error) {
      chunk.error = { name: error.name, message: error.message || String(error), stack: error.stack };
      tags['chunk.error'] = chunk.error.message.replace(/\s+/g, ' ').slice(0, 200).replace(/[\ud800-\udbff]$/, '');
    }
    send({
      message: d.kind ? c.text.retryFailed : c.text.unsupportedBrowser,
      level: d.kind ? 'error' : 'warning',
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
        c.text.loadTimeout +
        Math.round(d.timeoutMs / 1000) +
        (d.host ? c.text.network + d.host + ')' : c.text.boot),
      level: 'error',
      fingerprint: d.host ? ['app-load-timeout', 'network', d.host] : ['app-load-timeout', 'boot'],
      tags: tags,
      contexts: { load: d }
    });
  });
})(window);`
}
