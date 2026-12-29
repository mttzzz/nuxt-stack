import { createOwnError } from '../errors/own.ts'
import { createAppError } from '../errors/server.ts'
import { say } from '../words/access/index.ts'
import { say as errors } from '../words/errors/index.ts'

/* List refusals: text for a person, and a `code` on the strength of which the tab trusts that text. */

/** A malformed query is 400, not 500: a scanner or a stale tab must not create an event in Sentry. */
export function refuseQuery(message: string, details?: Record<string, unknown>): never {
  throw createOwnError({ statusCode: 400, message, code: 'INVALID_QUERY', details, said: { word: 'INVALID_QUERY' } })
}

export function refuseDepth(maxDepth: number): never {
  throw createAppError({
    statusCode: 400,
    message: errors.refusals.TOO_DEEP,
    code: 'TOO_DEEP',
    details: { maxDepth },
  })
}

export function refuseScope(): never {
  throw createAppError({ statusCode: 403, message: say.denied, code: 'FORBIDDEN' })
}
