import { defineTask } from 'nitro/task'

import { type Logger, createLogger } from './logger.ts'

export interface SentryTaskMeta {
  name: string
  description: string
}

/**
 * Задача Nitro (`server/tasks/<имя>.ts`), чей сбой заводит issue с тегом `source: task:<имя>`. Ошибка не пробрасывается: планировщик
 * Nitro хук `error` не зовёт, и она пропала бы молча. `run` получает логгер задачи.
 */
export function defineSentryTask<R extends Record<string, unknown>>({
  meta: { name, description },
  run,
}: {
  meta: SentryTaskMeta
  run: (context: { logger: Logger }) => Promise<R>
}) {
  const logger = createLogger(`task:${name}`)
  return defineTask({
    meta: { name, description },
    async run(): Promise<{ result: 'success' | 'error'; message?: string }> {
      try {
        return { result: 'success', ...(await run({ logger })) }
      } catch (error) {
        logger.error(`Task ${name} failed`, error)
        return { result: 'error', message: error instanceof Error ? error.message : String(error) }
      }
    },
  })
}
