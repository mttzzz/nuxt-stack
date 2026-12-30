import { defineTask } from 'nitro/task'

import { messageOf } from '../../postgres/refused-value.ts'
import { type Logger, createLogger } from './logger.ts'

export interface SentryTaskMeta {
  name: string
  description: string
}

/**
 * A Nitro task (`server/tasks/<name>.ts`) whose failure creates an issue with the tag `source: task:<name>`.
 * The error is not rethrown: the Nitro scheduler does not call the `error` hook, so it would be lost silently.
 * `run` receives the task's logger.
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
        return { result: 'error', message: error instanceof Error ? messageOf(error) : String(error) }
      }
    },
  })
}
