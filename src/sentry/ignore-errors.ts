import { STALE_CHUNK_PATTERNS } from '../deploy-guard/stale-chunk.ts'

/* Шум браузера, который не чинится в приложении. Sentry сверяет шаблоны с текстом сообщения, со значением исключения и с
   `Тип: значение`. */

const FRAMEWORK_NOISE: readonly RegExp[] = [
  /* Прерванный переход страниц: промис `startViewTransition()` Nuxt не ловит. */
  /Transition was aborted/u,
  /Transition was skipped/u,
  /skipTransition\(\) was called/u,
  /View transition update callback timed out/u,
  /document visibility state/u,
  /Skipped ViewTransition/iu,
  /* Манифест сборки не скачался: вкладка в фоне, смена сети, старая сборка после выкатки. Nuxt повторит сам. Другие коды NUXT_E500x —
     настоящие поломки, их не глушим. */
  /\/_nuxt\/builds\/(?:meta\/[\w-]+|latest)\.json/iu,
  /^\[NUXT_E5002\]$/u,
  /* Голый код без причины вслед за ошибкой старта. Саму ошибку шлёт хук `app:error`, со стеком. */
  /^\[NUXT_E1005\]$/u,
  /* A password manager or a translator has touched the ready-made HTML before the app started. Vue rebuilds the place, and a mismatch of the
     project's own shows in a test. */
  /^Hydration completed but contains mismatches\.$/u,
  /* @nuxt/icon не достучался до публичного CDN иконок: иконка просто не нарисована. */
  /\[Icon\] (?:failed to load|loading) icon/u,
  /* Storage и cookie запрещены самой средой — Safari в приватном режиме, браузер внутри мессенджера, — а трогает их код фреймворка. */
  /^(?:SecurityError: )?The operation is insecure\.?$/u,
  /Failed to read the '(?:session|local)Storage' property from 'Window': Access is denied for this document/u,
  /* Injected scripts and in-app browsers. The SDK drops these itself, but an event may leave without it. */
  /Object Not Found Matching Id:\d+, MethodName:simulateEvent/u,
  /Java exception was raised during method invocation$/u,
  /Java object is gone$/u,
  /Can't find variable: (?:gmo$|_AutofillCallbackHandler)/u,
  /can't redefine non-configurable property "solana"/u,
  /^Cannot redefine property: googletag$/u,
  /vv\(\)\.getRestrictions is not a function/u,
  /^undefined is not an object \(evaluating 'a\.[A-Z]'\)$/u,
  /* Штатная отмена запроса без причины. Необработанной её делает чужой код, обернувший fetch: расширение или антивирус. */
  /^AbortError: signal is aborted without reason$/u,
]

/* Хвост ` (host)` дописывает к значению события сам SDK. Текст с чем-то ещё после «Failed to fetch» — другая ошибка, её не глушим. */
const NETWORK_NOISE: readonly RegExp[] = [
  /^(?:TypeError: )?Failed to fetch(?: \([^()\s]+\))?$/u,
  /^(?:TypeError: )?Load failed(?: \([^()\s]+\))?$/u,
  /NetworkError when attempting to fetch resource/u,
  /* Тот же обрыв через `$fetch`. Истёкший срок и отмена выглядят так же, но с другим текстом: о них решает приложение. */
  /^(?:FetchError: )?\[[A-Z]+\] "[^"]*": <no response> (?:Failed to fetch|Load failed)/u,
  /^Page not found: /u,
]

/** `ignoreErrors` браузерного SDK. */
export function buildIgnoreErrors(
  ignoreNetworkErrors: boolean,
  additional: readonly (string | RegExp)[],
): (string | RegExp)[] {
  return [
    ...FRAMEWORK_NOISE,
    /* Сбой загрузки чанка ведёт deploy guard: он перезагружает вкладку, а о неудаче сообщает событиями окна (events.ts). */
    ...STALE_CHUNK_PATTERNS,
    ...(ignoreNetworkErrors ? NETWORK_NOISE : []),
    ...additional,
  ]
}
