import { CHUNK_RELOAD_BLOCKED_EVENT } from '../events.ts'
import { RETRY_MARKER, RETRY_MARKER_IN_SEARCH } from '../retry-marker.ts'
import { STALE_CHUNK_PATTERNS } from '../stale-chunk.ts'
import type { DeployGuardOptions } from '../types.ts'
import { EMIT_HELPER, screenHelpers, toInlineLiteral } from './helpers.ts'

/* Страница не загрузилась: чанк или entry упал ДО монтирования. Роутер Nuxt начинает первую навигацию раньше любых плагинов, поэтому
   ловить такой сбой может только скрипт из <head>: без него одна потеря пакета — это мёртвая вкладка с английской страницей 500.

   - Первый сбой — автоповтор с маркером `sdg-retry`, повторный — экран с кнопкой и событие `retry-failed`. Маркер сразу убирается из
     адреса: роутер и F5 его не видят, а «автоповтор потрачен» помнит состояние документа.
   - Загрузку остановили («Стоп», `window.stop()`, браузер) до запуска entry: `readyState` — `complete`, а `DOMContentLoaded` не было и не
     будет, ошибок нет. Повтор — когда вкладка СТАНОВИТСЯ видимой: на видимой «Стоп» мог нажать сам человек. Safari не меняет и
     `readyState` — там о такой странице сообщит только сторож (load-watchdog.ts).
   - Чужой сбой — не наш. Страницу открыли ещё раз, пока прошлая догружалась: Safari обрывает её импорты, когда `window` — уже новое окно, и
     событие приходит сюда. Узнаётся по тому, что сделано оно в другом окне.
   - Уходящий документ не трогаем (`leaving`, см. load-state.ts). Навигация тоже обрывает загрузку, и без этой пометки она неотличима от
     остановленной. Safari на iOS не шлёт `beforeunload`, и об уходе документ узнаёт там на `pagehide` — когда новый сайт уже ответил. Чанк,
     который упал сам и ровно в этом промежутке, вернёт человека на прежнюю ссылку: редкость, ради которой ничего не строим. */
export function buildDeadLoadScript(options: { theme: DeployGuardOptions['theme']; buildAssetsDir: string }): string {
  return String.raw`(function () {${EMIT_HELPER}${screenHelpers(options.theme)}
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
    add(screen.card, 'p', 'margin:0;font-size:18px;font-weight:600;text-align:center', 'Загружаем страницу…');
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
    var screen = openScreen('data-sdg-dead-load', 'Страница не загрузилась');
    screen.root.setAttribute('data-sdg-state', 'failed');
    addText(screen, 'Проверьте подключение к интернету и нажмите «Обновить».');
    addButton(screen, 'Обновить', function () {
      location.replace(retryUrl(location.href, kind));
    }).focus();
    var detail = { reason: 'retry-failed', kind: kind };
    if (error) {
      detail.error = error;
    }
    if (url) {
      detail.url = url;
    }
    emit('${CHUNK_RELOAD_BLOCKED_EVENT}', detail);
  }

  function retryStopped() {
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
      retryStopped();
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
  document.addEventListener('visibilitychange', retryStopped);
})();`
}
