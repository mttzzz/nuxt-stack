import type { Nuxt } from 'nuxt/schema'

import { toInlineLiteral } from '../deploy-guard/inline/helpers.ts'
import { addInlineScript } from '../inline-scripts/setup.ts'
import { type RoutedPage, sessionlessPages } from './public-pages.ts'

/* ЗАПРОС «КТО ВОШЁЛ» ВМЕСТЕ С HTML. Без него страница ждёт по очереди: HTML, код, сессию, данные. Клиент Better Auth, который заводит
   проект, о нём не знает: `fetch` он берёт из глобала, а глобал скрипт из <head> подменяет раньше любого кода. */

/* Столько живёт ранний ответ, и столько же ждём молчащий сервер. */
const FRESH_MS = 10_000

/**
 * Скрипт в <head>, синтаксис — ES5. `skip` — источник регулярки: на страницах с таким `location.pathname` запроса нет.
 *
 * - Годится только удачный ответ, дошедший целиком. С чужим сбоем первое чтение приложения ждало бы повтора пять секунд.
 * - `no-store`: одинаковые запросы Chromium ставит в очередь к своему кешу, и за молчащим ранним чтение самого приложения простояло бы до
 *   двадцати секунд.
 * - Решает первый же запрос к Better Auth: на тот же вопрос — ранний ответ, любой другой его отменяет. После входа он уже неверен, а клиент
 *   со своими заголовками спрашивает о другом.
 * - `Proxy`, а не функция: без ловушки он зовёт родной `fetch` сам. Функция осталась бы в стеке каждого сетевого сбоя, и Sentry завёл бы на
 *   них новые issue.
 * - Возраст ответа — по часам, а не таймером: во сне и в кеше «назад — вперёд» таймеры стоят.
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

/** Проекту делать нечего: какие страницы открыты всем, известно при сборке. */
export function setupEarlySession(nuxt: Nuxt): void {
  const { app, experimental } = nuxt.options
  /* Иначе `access` из `definePageMeta` при сборке не виден. */
  experimental.extraPageMetaExtractionKeys = [...(experimental.extraPageMetaExtractionKeys ?? []), 'access']
  let pages: RoutedPage[] = []
  nuxt.hook('pages:resolved', (resolved) => {
    pages = resolved
  })
  addInlineScript(
    {
      name: 'access-early-session',
      position: 'head',
      /* Страницы становятся известны после модулей, а текст просит уже сборка сервера. */
      get code() {
        const baseURL = app.baseURL.replace(/\/?$/u, '/')
        return buildEarlySessionScript({ baseURL, skip: sessionlessPages(pages, baseURL) })
      },
    },
    nuxt,
  )
}
