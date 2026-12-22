import { createAppError } from '../errors/server.ts'

/* Отказы списков: текст для человека и `code`, по которому вкладка ему верит. */

/** Кривой запрос — 400, а не 500: сканер и старая вкладка не должны заводить событие в Sentry. */
export function refuseQuery(message: string, details?: Record<string, unknown>): never {
  throw createAppError({ statusCode: 400, message, code: 'INVALID_QUERY', details })
}

export function refuseDepth(maxDepth: number): never {
  throw createAppError({
    statusCode: 400,
    message: 'Дальше список не листается: уточните поиск или фильтр',
    code: 'TOO_DEEP',
    details: { maxDepth },
  })
}

export function refuseScope(): never {
  throw createAppError({ statusCode: 403, message: 'У вас нет доступа к этому ресурсу', code: 'FORBIDDEN' })
}
