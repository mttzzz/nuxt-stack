import { LOAD_TIMEOUT_EVENT } from '../events.ts'
import { EMIT_HELPER } from './helpers.ts'

/* Приложение не поднялось, и никто не упал: завис стиль или entry, загрузку остановили, старт застрял. Ни ошибки, ни SDK — сообщить
   может только скрипт из <head>.

   - Считается ВИДИМОЕ время. У фоновой, замороженной и уснувшей вкладки таймеры стоят, и одного `setTimeout` хватило бы, чтобы сообщать о
     вкладках, которых никто не видел. Тик раз в секунду прибавляет не больше двух: пауза без тиков — это сон, а не ожидание.
   - Автоповтор счёт не останавливает: страница обязана была уйти, а если не ушла — об этом и отчёт.
   - Пока приложение ждёт сессию (`waiting`), оно живо, и счёт начинается заново: сбой базы — не сбой запуска. Зависло после — отчёт будет.
   - Критичный ресурс — без которого приложение не стартует; завис — нет записи Resource Timing (она появляется по окончании загрузки).
     Обычные `async` и `nomodule` не в счёт: первые старту не нужны, вторые браузер с модулями не грузит вовсе. */
export function buildLoadWatchdogScript(loadTimeoutMs: number): string {
  return String.raw`(function () {${EMIT_HELPER}
  var state = window.__sdg;
  if (!state) {
    return;
  }
  var TIMEOUT_MS = ${String(loadTimeoutMs)};
  var openedAt = Date.now();
  var lastTickAt = openedAt;
  var visibleMs = 0;
  var parsed = false;
  var errors = [];
  var timer = setInterval(tick, 1000);

  function tick() {
    if (state.phase === 'mounted' || state.phase === 'failed') {
      clearInterval(timer);
      return;
    }
    var now = Date.now();
    if (state.waiting) {
      openedAt = lastTickAt = now;
      visibleMs = 0;
      return;
    }
    var gap = now - lastTickAt;
    lastTickAt = now;
    if (gap > 0 && document.visibilityState === 'visible') {
      visibleMs += Math.min(gap, 2000);
    }
    if (visibleMs >= TIMEOUT_MS) {
      clearInterval(timer);
      report(now - openedAt);
    }
  }

  function report(elapsedMs) {
    var load = scan();
    var detail = {
      reason: 'load-timeout',
      timeoutMs: TIMEOUT_MS,
      visibleMs: visibleMs,
      hiddenMs: Math.max(0, elapsedMs - visibleMs),
      elapsedMs: elapsedMs,
      url: state.openedUrl,
      stage: load.pendingCount > 0 || document.readyState === 'loading' ? 'network' : 'boot',
      readyState: document.readyState,
      online: navigator.onLine,
      pending: load.pending,
      pendingCount: load.pendingCount,
      criticalCount: load.criticalCount,
      vueMounted: !!document.querySelector('[data-v-app]'),
      domContentLoaded: parsed,
      errors: errors
    };
    if (state.failedKind) {
      detail.kind = state.failedKind;
    }
    if (detail.stage === 'network') {
      detail.host = load.host || location.host;
    }
    emit('${LOAD_TIMEOUT_EVENT}', detail);
  }

  function scan() {
    var load = { criticalCount: 0, pendingCount: 0, pending: [], host: '' };
    var loaded = {};
    performance.getEntriesByType('resource').forEach(function (entry) {
      loaded[entry.name] = true;
    });
    var nodes = document.querySelectorAll('link[href], script[src]');
    for (var i = 0; i < nodes.length; i++) {
      var url = nodes[i].src || nodes[i].href;
      if (!isCritical(nodes[i])) {
        continue;
      }
      load.criticalCount++;
      if (loaded[url]) {
        continue;
      }
      load.pendingCount++;
      load.host = load.host || parse(url).host;
      if (load.pendingCount <= 5) {
        load.pending.push(shortUrl(url));
      }
    }
    return load;
  }

  function isCritical(node) {
    if (node.tagName === 'SCRIPT') {
      return node.type === 'module' || !(node.async || node.hasAttribute('nomodule'));
    }
    if (/(^|\s)modulepreload(\s|$)/.test(node.rel)) {
      return true;
    }
    return (
      /(^|\s)stylesheet(\s|$)/.test(node.rel) &&
      !/(^|\s)alternate(\s|$)/.test(node.rel) &&
      !node.disabled &&
      (!node.media || matchMedia(node.media).matches)
    );
  }

  function parse(url) {
    var link = document.createElement('a');
    link.href = url;
    return link;
  }

  function shortUrl(url) {
    var link = parse(url);
    return (link.host + link.pathname).slice(0, 120);
  }

  function note(message, source) {
    if (errors.length < 3 && state.phase === 'loading') {
      errors.push(source ? { message: message.slice(0, 200), source: source } : { message: message.slice(0, 200) });
    }
  }

  document.addEventListener('visibilitychange', function () {
    lastTickAt = Date.now();
  });
  document.addEventListener('DOMContentLoaded', function () {
    parsed = true;
  });
  window.addEventListener('error', function (event) {
    note(event.message, event.filename && shortUrl(event.filename) + ':' + event.lineno + ':' + event.colno);
  });
  window.addEventListener('unhandledrejection', function (event) {
    note(String((event.reason && event.reason.message) || event.reason));
  });
})();`
}
