import {
  type BunOptions,
  bunHttpServerIntegration,
  bunServerIntegration,
  captureConsoleIntegration,
  consoleIntegration,
  contextLinesIntegration,
  eventFiltersIntegration,
  functionToStringIntegration,
  httpIntegration,
  linkedErrorsIntegration,
  modulesIntegration,
  nodeContextIntegration,
  onUncaughtExceptionIntegration,
  onUnhandledRejectionIntegration,
  processSessionIntegration,
  requestDataIntegration,
} from '@sentry/bun'
import type { Event, EventHint, Integration } from '@sentry/core'

import { DATA_COLLECTION } from './data-collection.ts'
import { isDeliberateRefusal, isUnhandledHttpError, thrownValue } from './http-error.ts'
import { withReadableTitle } from './readable-title.ts'

/* Опции серверного `Sentry.init`. Интеграции перечислены поимённо, умолчания SDK не берутся: от версии к версии они расширяются, а часть из
   них здесь вредна. Fetch забивает крошки исходящими запросами, Dedupe режет одинаковые события всего процесса, NodeSystemError вырезает
   путь из текста ENOENT, интеграции фреймворков при каждом старте жалуются на диагностические каналы. */

/* Ни тел запросов, ни сессий на каждый запрос. */
const REQUESTS = { maxRequestBodySize: 'none', sessions: false } as const

/* ofetch пишет в текст ошибки адрес целиком, а в query внешних API бывают ключи и персональные данные. */
const FETCH_ERROR_QUERY = /(?<call>\[[A-Z]+\] "[^"?]*)\?[^"]*/gu

/* Событие к этому моменту уже сведено SDK к простым данным. Экземпляры классов (служебные поля SDK) остаются как есть. */
function withoutFetchQuery<T>(value: T): T
function withoutFetchQuery(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll(FETCH_ERROR_QUERY, '$<call>')
  if (Array.isArray(value)) return value.map((item: unknown) => withoutFetchQuery(item))
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutFetchQuery(item)]))
}

/* Непойманную ошибку h3 печатает сам, а её же с настоящим типом шлёт хук `error` (capture-nitro-error.ts): строка консоли — дубль.
   Намеренный 4xx печатает кеш Nitro, это тоже не событие. */
function isEchoOfHook(event: Event, { originalException }: EventHint): boolean {
  if (event.logger !== 'console') return false
  return isUnhandledHttpError(originalException)
    ? thrownValue(originalException) != null
    : isDeliberateRefusal(originalException)
}

export function buildServerSentryOptions({
  extraIntegrations,
  ...identity
}: Pick<BunOptions, 'dsn' | 'release' | 'enabled'> & { extraIntegrations: Integration[] }): BunOptions {
  return {
    ...identity,
    integrations: [
      eventFiltersIntegration(),
      functionToStringIntegration(),
      linkedErrorsIntegration(),
      requestDataIntegration(),
      consoleIntegration(),
      captureConsoleIntegration({ levels: ['warn', 'error'] }),
      onUncaughtExceptionIntegration(),
      onUnhandledRejectionIntegration(),
      contextLinesIntegration(),
      nodeContextIntegration(),
      modulesIntegration(),
      processSessionIntegration(),
      bunServerIntegration(REQUESTS),
      bunHttpServerIntegration(REQUESTS),
      httpIntegration(REQUESTS),
      ...extraIntegrations,
    ],
    /* Внешние сервисы не получают заголовков `sentry-trace` и `baggage`. */
    tracePropagationTargets: [],
    /* Без этого SDK на Bun правит загружаемые модули ради спанов, которых здесь нет. */
    enableRuntimeChannelInjection: false,
    dataCollection: DATA_COLLECTION,
    attachStacktrace: true,
    normalizeDepth: 8,
    /* Запрос наружу через node:http. SDK прячет в его query только ключи, а личные данные — нет. */
    beforeBreadcrumb: (breadcrumb) => {
      if (breadcrumb.category === 'http') delete breadcrumb.data?.['url.query']
      return breadcrumb
    },
    beforeSend: (event, hint) => (isEchoOfHook(event, hint) ? null : withoutFetchQuery(withReadableTitle(event))),
  }
}
