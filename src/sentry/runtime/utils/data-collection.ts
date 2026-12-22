import type { ExhaustiveDataCollection } from '@sentry/core'

/**
 * Что Sentry кладёт в события — по всем категориям и явно: умолчания SDK шире и меняются от версии к версии. Новую категорию SDK без
 * решения здесь не пропустит проверка типов. Тела запросов, задачи очередей и содержимое MCP не собираются: там пароли и платежи.
 * Значения cookie сессии, `authorization` и ключей в query SDK сам заменяет на `[Filtered]`.
 */
export const DATA_COLLECTION = {
  userInfo: true,
  cookies: true,
  httpHeaders: { request: true, response: true },
  httpBodies: [],
  urlQueryParams: true,
  graphQL: { document: true, variables: true },
  genAI: { inputs: true, outputs: true },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: true,
  queues: false,
  stackFrameVariables: true,
  frameContextLines: 7,
} satisfies ExhaustiveDataCollection
