/* The text of a failed drizzle query is the query with its values — the words of a person, the bytes of a picture: only the code of the
   failure and the places of the stack may leave the process. */

import { isDatabaseQueryFailure } from './errors.ts'
import { CAUSE_DEPTH } from './root-cause.ts'
import { isUnstorableText } from './sql-state.ts'

/** SQLSTATE, or the driver's own code of a lost connection. */
export function codeOf(error: unknown): string | undefined {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    const found = ['errno' in link ? link.errno : undefined, 'code' in link ? link.code : undefined].find(
      (value) => typeof value === 'string',
    )
    if (found !== undefined) return found
    link = link.cause
  }
  return undefined
}

/* A character the database does not store stays as it is, the wrappers answer 400 to it. */
function withoutValues(label: string, error: unknown): unknown {
  if (!isDatabaseQueryFailure(error) || isUnstorableText(error)) return error
  const code = codeOf(error)
  const clean = Object.assign(new Error(`${label}: запрос к базе не выполнен (${code ?? 'без кода'})`), { code })
  const stack = error instanceof Error ? error.stack : undefined
  const frames = stack?.split('\n').filter((line) => /^\s+at /u.test(line)) ?? []
  clean.stack = [`Error: ${clean.message}`, ...frames].join('\n')
  return clean
}

/** The runner of one part's work: a failure of the database comes out under the name of the part, without the values of its query. */
export const quietFor =
  (label: string) =>
  async <Result>(work: () => Promise<Result>): Promise<Result> => {
    try {
      return await work()
    } catch (error) {
      throw withoutValues(label, error)
    }
  }
