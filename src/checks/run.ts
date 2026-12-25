import { withScope } from '@sentry/bun'
import { sql } from 'drizzle-orm'

import { createLogger } from '../sentry/runtime/logger.ts'
import { type Answer, askAll, type ChecksOptions } from './ask.ts'
import { answers, type Told } from './table.ts'

export interface ChecksReport {
  asked: number
  /** Имя вопроса → сколько строк, которых быть не должно. */
  found: Record<string, number>
  /** Имя вопроса → почему ответа нет. */
  unanswered: Record<string, string>
}

/* Столько ключей хватает, чтобы начать разбираться; остальные отдаст сам запрос. */
const MAX_NAMED = 20

const logger = createLogger('checks')

/* Issue — на каждую новость, а не на вопрос: пока открыт прежний, о четвёртой строке рядом с тремя старыми никто бы не узнал. Те же строки
   вернулись — тот же issue. */
function tell(level: 'error' | 'warn', about: string[], message: string, fields: Record<string, unknown>): void {
  withScope((scope) => {
    scope.setFingerprint(['checks', ...about])
    logger[level](message, fields)
  })
}

const newOnes = (now: string[], before: string[]): string[] => [...new Set(now).difference(new Set(before))]

/** Говорит только о том, чего в прошлый раз не было. */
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
 * Задаёт вопросы, сравнивает ответы с прошлыми и сообщает только о новом: строка, вопрос без ответа, лишнее исключение. Прошлые ответы лежат в
 * таблице, её ставит `checksSchema` из `/checks/migrate`. Звать из расписания.
 */
export function runChecks(options: ChecksOptions): Promise<ChecksReport> {
  return options.db.transaction(async (tx) => {
    /* Два сервера разом: второй ждёт первого и видит, о чём тот уже сказал. */
    await tx.execute(sql`lock table ${answers} in exclusive mode`)
    const stored = new Map((await tx.select().from(answers)).map(({ name, told }) => [name, told]))
    const toldOf = ({ name }: Answer): Told => stored.get(name) ?? { ids: [], unneeded: [] }

    const asked = await askAll(tx, options)
    const rows = asked.map((answer) => {
      const { name, ids, unneeded, failure } = answer
      /* Без ответа прежние строки остаются известными: иначе следующий удачный назвал бы их новыми. */
      return { name, told: failure === undefined ? { ids, unneeded } : { ...toldOf(answer), failure } }
    })
    await tx
      .insert(answers)
      .values(rows)
      .onConflictDoUpdate({ target: answers.name, set: { told: sql`excluded.told` } })

    /* После записи: с оборванным соединением «ответа нет» сказал бы каждый вопрос, а так падает весь прогон. И до COMMIT: не пройдёт он — в
       следующий раз скажем ещё раз, а промолчать нельзя. */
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
