import { withScope } from '@sentry/bun'
import { sql } from 'drizzle-orm'

import { createLogger } from '../sentry/runtime/logger.ts'
import { type Answer, askAll, type ChecksOptions } from './ask.ts'
import { answers, type Told } from './table.ts'

export interface ChecksReport {
  asked: number
  /** Check name → number of rows that must not exist. */
  found: Record<string, number>
  /** Check name → why there is no answer. */
  unanswered: Record<string, string>
}

/* This many keys are enough to start investigating; the query itself returns the rest. */
const MAX_NAMED = 20

const logger = createLogger('checks')

/* An issue per piece of news, not per question: while the previous one is open, nobody would learn of a fourth
   row next to three old ones. The same rows came back — the same issue. */
function tell(level: 'error' | 'warn', about: string[], message: string, fields: Record<string, unknown>): void {
  withScope((scope) => {
    scope.setFingerprint(['checks', ...about])
    logger[level](message, fields)
  })
}

const newOnes = (now: string[], before: string[]): string[] => [...new Set(now).difference(new Set(before))]

/** Reports only what was not there the last time. */
function tellNews({ name, says, ids, unneeded, failure }: Answer, before: Told): void {
  if (failure !== undefined) {
    if (failure !== before.failure) tell('error', [name, 'failure'], `${name}: ответа нет`, { error: failure })
    return
  }
  const rows = newOnes(ids, before.ids)
  if (rows.length > 0) {
    const named = rows.slice(0, MAX_NAMED)
    tell('error', [name, ...named], `${says}: новых ${rows.length}, всего ${ids.length}`, { check: name, ids: named })
  }
  const spare = newOnes(unneeded, before.unneeded)
  if (spare.length > 0) {
    tell('warn', [name, 'except', ...spare], `${name}: исключения больше не нужны, уберите их`, { ids: spare })
  }
}

/**
 * Asks the questions, compares the answers with the previous ones and reports only what is new: a row, an
 * unanswered question, an unneeded exception. Previous answers are kept in a table, which is created by
 * `checksSchema` from `/checks/migrate`. Call it from a schedule.
 */
export function runChecks(options: ChecksOptions): Promise<ChecksReport> {
  return options.db.transaction(async (tx) => {
    /* Two servers in parallel: the second waits for the first and sees what it has already reported. */
    await tx.execute(sql`lock table ${answers} in exclusive mode`)
    const stored = new Map((await tx.select().from(answers)).map(({ name, told }) => [name, told]))
    const toldOf = ({ name }: Answer): Told => stored.get(name) ?? { ids: [], unneeded: [] }

    const asked = await askAll(tx, options)
    const rows = asked.map((answer) => {
      const { name, ids, unneeded, failure } = answer
      /* With no answer the previous rows stay known: otherwise the next successful one would call them new. */
      return { name, told: failure === undefined ? { ids, unneeded } : { ...toldOf(answer), failure } }
    })
    await tx
      .insert(answers)
      .values(rows)
      .onConflictDoUpdate({ target: answers.name, set: { told: sql`excluded.told` } })

    /* After the write: with a broken connection every question would report «ответа нет», whereas this way the
       whole run fails. And before COMMIT: if it fails, we will report again next time, but staying silent is not
       an option. */
    for (const answer of asked) tellNews(answer, toldOf(answer))

    const report: ChecksReport = { asked: asked.length, found: {}, unanswered: {} }
    for (const { name, ids, failure } of asked) {
      if (failure !== undefined) report.unanswered[name] = failure
      else if (ids.length > 0) report.found[name] = ids.length
    }
    logger.info('вопросы к данным заданы', report)
    return report
  })
}
