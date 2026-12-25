/* ПУЛЬС ОБМЕНОВ С ЧУЖИМИ СЛУЖБАМИ. Задача прошла, а дело не сделано: ответ пуст, ошибка лежит в теле с кодом 200, токена нет, и код вышел
   раньше. Исключения не было, поэтому очередь зелёная, а Sentry молчит. Исход называет сам код, здесь он только считается: что из этого
   тревога, решает правило алерта. */

import { type AnyRelations, type SQL, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { rootCauseMessage } from '../postgres/root-cause.ts'
import { hasSqlState, someCause } from '../postgres/sql-state.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { clip } from '../sentry/runtime/utils/clip.ts'
/* Из своего файла, а не из `/logger`: юниты проектов подменяют тот модуль одним `createLogger`. */
import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'
import { cleanText } from '../sentry/runtime/utils/server-text.ts'
import { withDeadline } from '../server/deadline.ts'

const REASON_LENGTH = 200
const WAIT_MS = 1_000

const logger = createLogger('flows')

/** Поток — один обмен с чужой службой. По `kind` правило решает, что считать тишиной, `everySeconds` — ритм обмена: docs/flows.md. */
export type Flow =
  | { title: string; kind: 'schedule'; everySeconds: number }
  | { title: string; kind: 'people' | 'rare'; everySeconds?: never }
export type FlowList = Readonly<Record<string, Flow>>

export type Done<T> = { kind: 'done'; items: number; value: T }
/** `reason` — текст проекта или пойманное исключение. */
export type NotDone = { kind: 'refused' | 'skipped'; reason: unknown; value: undefined }
export type Outcome = Done<unknown> | NotDone

/** Обмен прошёл: `items` — сколько всего пришло или ушло, ноль — честное «нового нет». `value` получит тот, кто позвал `run`. */
export function done(items: number): Done<undefined>
export function done<T>(items: number, value: T): Done<T>
export function done(items: number, value?: unknown): Done<unknown> {
  return { kind: 'done', items, value }
}

/** Служба отказала, или её ответ не годится. */
export const refused = (reason: string): NotDone => ({ kind: 'refused', reason, value: undefined })

/** До службы дело не дошло: нет токена, выключено. Это не успех: поток, который только пропускают, поднимет тревогу. */
export const skipped = (reason: string): NotDone => ({ kind: 'skipped', reason, value: undefined })

/** Экземпляр drizzle проекта, а не транзакция: неудачная запись оборвала бы и её. */
export type FlowsDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'execute'>

export interface Flows<List extends FlowList> {
  /** Выполняет работу и записывает исход, который она назвала. Исключение — отказ, и вызвавший получает его же. */
  run: <O extends Outcome>(name: keyof List & string, work: () => Promise<O>) => Promise<O['value']>
  /** Записывает исход работы, сделанной в другом месте. Не бросает. */
  record: (name: keyof List & string, outcome: Outcome) => Promise<void>
}

/* В тексте ошибки бывает что угодно: тело ответа, SQL с данными людей, ключ в адресе. Остаётся первая строка корня причины до первой `{` или
   тега, без секретов, а от адреса — только хост: ключ бывает и в пути. Режется текст ещё до чистки: на мегабайтах она остановила бы процесс. */
function reasonText(reason: unknown): string {
  const start = rootCauseMessage(reason).slice(0, 2_000)
  const text = cleanText(start.replaceAll(/^\s+|(?:[\n\r{]|<[a-z!?]|\[object ).*$/gisu, ''))
    .replaceAll(/(?<host>\w:\/\/[^\s/?#"]+)[^\s"]*/gu, '$<host>')
    /* Нулевой байт Postgres не хранит и отверг бы всю запись. */
    .replaceAll(/[\s\p{Cc}]+/gu, ' ')
  return clip(text, REASON_LENGTH).replace(/[ :[]+$/u, '') || (reason instanceof Error ? reason.name : 'без причины')
}

function changes(outcome: Outcome): SQL {
  if (outcome.kind === 'done') {
    if (outcome.items > 0) return sql`done = done + 1, items = items + ${outcome.items}, last_success_at = now()`
    if (outcome.items === 0) return sql`empty = empty + 1, last_success_at = now()`
    /* Поле ответа переименовали, и вместо числа пришло `undefined`: это поломка, а не «пусто». */
    return changes(refused(`done(${outcome.items})`))
  }
  const counter = sql.identifier(outcome.kind)
  return sql`${counter} = ${counter} + 1, last_failure_at = now(), last_reason = ${reasonText(outcome.reason)}`
}

/** Пульс в базе проекта; таблицу и строки ставит `flowsSchema` из `/flows/migrate`. `flows` — тот же список: по нему проверяются имена. */
export function createFlows<List extends FlowList>({ db }: { db: FlowsDatabase; flows: List }): Flows<List> {
  /* Раз в сутки на причину: пока та жива, записей были бы сотни. */
  const throttle = createLogThrottle(24 * 60 * 60_000)

  /* Не бросает: пульс не повод ронять работу, о которой он говорит. */
  async function write(name: string, outcome: Outcome): Promise<void> {
    try {
      /* Попытку остановила выкатка. О службе это ничего не говорит: скажет следующая. */
      if (outcome.kind !== 'done' && someCause(outcome.reason, (link) => link.name === 'AbortError')) return
      await db.execute(sql`update nuxt_stack_flows.flows set ${changes(outcome)} where name = ${name}`)
    } catch (error) {
      /* Только корень причины: в обёртке drizzle — запрос с `last_reason`, а ей не место вне базы проекта. */
      const cause = rootCauseMessage(error)
      if (throttle(cause) === undefined) return
      /* Таблицы нет или роль подов её не видит: это не обрыв, само не пройдёт. */
      if (hasSqlState(error, '42P01') || hasSqlState(error, '42501'))
        logger.warn('пульс не пишется: нужен шаг мигратора flowsSchema', { error: cause })
      else logger.info('пульс не записан', { error: cause })
    }
  }

  /* Срок ограничивает ожидание, а не запись: очнётся база — исход дойдёт. */
  async function record(name: string, outcome: Outcome): Promise<void> {
    await withDeadline(write(name, outcome), WAIT_MS)
  }

  return {
    record,
    async run<O extends Outcome>(name: string, work: () => Promise<O>): Promise<O['value']> {
      let outcome: O
      try {
        outcome = await work()
      } catch (error) {
        await record(name, { kind: 'refused', reason: error, value: undefined })
        throw error
      }
      await record(name, outcome)
      return outcome.value
    },
  }
}
