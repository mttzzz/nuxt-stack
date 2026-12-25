import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { drizzle } from 'drizzle-orm/postgres-js'

import { type Answer, askChecks, type Checks } from '../checks/index.ts'
import { createPostgresClient } from '../postgres/client.ts'

const DEFAULT_CHECKS = 'server/checks.ts'

function lineOf({ name, says, ids, unneeded, failure }: Answer): string {
  if (failure !== undefined) return `✗ ${name}: ответа нет: ${failure}`
  const rows = ids.length === 0 ? [] : [`${says}, строк ${ids.length}: ${ids.join(', ')}`]
  const spare = unneeded.length === 0 ? [] : [`исключения больше не нужны: ${unneeded.join(', ')}`]
  return `✗ ${name}: ${[...rows, ...spare].join('; ')}`
}

/** Asks the project's questions of the database from `POSTGRES_URL` and prints the answers:
 *  no database writes and no Sentry. Code 1: not all clean. */
export async function main([file = DEFAULT_CHECKS]: readonly string[]): Promise<void> {
  if (!existsSync(file)) throw new Error(`Нет ${file}: export default { … } satisfies Checks из /checks`)
  const { default: checks }: { default?: Checks } = await import(resolve(file))
  if (checks === undefined) throw new Error(`${file}: нет default-экспорта с вопросами`)

  const client = createPostgresClient({ applicationName: 'data-checks', max: 1 })
  try {
    const startedAt = performance.now()
    const answers = await askChecks({ db: drizzle({ client }), checks })
    const dirty = answers.filter(
      ({ ids, unneeded, failure }) => failure !== undefined || ids.length + unneeded.length > 0,
    )
    for (const answer of dirty) console.log(lineOf(answer))
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
    console.log(`вопросов ${answers.length} за ${seconds} с, чисто у ${answers.length - dirty.length}`)
    if (dirty.length > 0) process.exitCode = 1
  } finally {
    await client.end({ timeout: 5 })
  }
}
