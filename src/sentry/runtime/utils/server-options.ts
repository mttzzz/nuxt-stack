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

import { cleanStrings } from '../../privacy.ts'
import { DATA_COLLECTION } from './data-collection.ts'
import { isDeliberateRefusal, isUnhandledHttpError, thrownValue } from './http-error.ts'
import { withReadableTitle } from './readable-title.ts'
import { cleanText } from './server-text.ts'

/* Опции серверного `Sentry.init`. Интеграции перечислены поимённо, умолчания SDK не берутся: от версии к версии они расширяются, а часть из
   них здесь вредна. Fetch забивает крошки исходящими запросами, Dedupe режет одинаковые события всего процесса, NodeSystemError вырезает
   путь из текста ENOENT, интеграции фреймворков при каждом старте жалуются на диагностические каналы. */

/* Ни тел запросов, ни сессий на каждый запрос. */
const REQUESTS = { maxRequestBodySize: 'none', sessions: false } as const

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
      /* Ошибку уже пишет вход сервера (../../../server/process-errors.ts): SDK повторил бы её ещё двумя записями. */
      onUnhandledRejectionIntegration({ mode: 'none' }),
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
    beforeSend: (event, hint) => (isEchoOfHook(event, hint) ? null : cleanStrings(withReadableTitle(event), cleanText)),
  }
}
