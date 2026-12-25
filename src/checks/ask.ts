/* ВОПРОСЫ К ДАННЫМ: каждый — запрос строк, которых в базе быть не должно. Спрашивает только чтением и со сроком, а вопрос, который задать не
   удалось, — тоже ответ: «чисто» по нему не скажешь. */

import { type AnyRelations, type SQLWrapper, sql, TransactionRollbackError } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { rootCauseMessage } from '../postgres/root-cause.ts'
import { someCause } from '../postgres/sql-state.ts'

export interface Check {
  /** Что не так — словами для человека: «заказ отправлен без единой позиции». */
  says: string
  /** Строки, которых быть не должно. Берётся только колонка `id` — ключ строки: он попадёт в журнал и в Sentry. */
  find: SQLWrapper
  /** Известные исключения: `id` и причина. */
  except?: Readonly<Record<string, string>>
}

/** Имя вопроса → вопрос. Под этим именем помнится прошлый ответ. */
export type Checks = Readonly<Record<string, Check>>

/** Экземпляр drizzle проекта. */
export type ChecksDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'transaction'>
export type Transaction = Parameters<Parameters<ChecksDatabase['transaction']>[0]>[0]

export interface ChecksOptions {
  db: ChecksDatabase
  checks: Checks
  /** Срок одного вопроса, по умолчанию 10 секунд. Держите его меньше срока запроса у клиента базы. */
  deadlineMs?: number
}

export interface Answer {
  name: string
  says: string
  /** Строки, которых быть не должно, кроме исключений. */
  ids: string[]
  /** Исключения, под которыми таких строк уже нет. */
  unneeded: string[]
  /** Почему ответа нет: `ids` и `unneeded` тогда пусты и ничего не значат. */
  failure?: string | undefined
}

/* Больше — это уже не список нарушений, а память пода: вопрос ошибся или сломалось сразу всё. */
const MAX_ROWS = 10_000
/* Почта, телефон с плюсом и имя с фамилией сюда не проходят: спросили не ключ. */
const KEY = /^[\p{L}\p{N}_.:/#-]{1,100}$/u

/* Отказ Postgres цитирует значения строк (`invalid input syntax for type integer: "…"`), а в событии им не место. Без них — отказы о самом
   запросе: синтаксис и имена, запись в режиме чтения, срок и ресурсы. */
const FREE_OF_DATA = /^(?:0A|25|42|53|54|57)/u
const SQL_STATE = /^[0-9A-Z]{5}$/u

/* У postgres.js он в `code`, у Bun.SQL — в `errno`. */
function sqlStateOf(error: unknown): string | undefined {
  let state: string | undefined
  someCause(error, (link) => {
    state = ['errno', 'code'].map((key) => String(Reflect.get(link, key))).find((value) => SQL_STATE.test(value))
    return state !== undefined
  })
  return state
}

function reasonOf(error: unknown): string {
  const state = sqlStateOf(error)
  return state === undefined || FREE_OF_DATA.test(state) ? rootCauseMessage(error) : `отказ базы ${state}`
}

/* Точка сохранения — на каждый вопрос: после отказа транзакция Postgres ничего больше не исполняет. Откатывается она всегда, вместе с ней кончается
   и запрет записи: удачную postgres.js оставляет открытой до конца транзакции. */
async function idsOf(tx: Transaction, find: SQLWrapper): Promise<string[]> {
  let rows: Array<{ id: string | null }> = []
  try {
    await tx.transaction(async (asking) => {
      await asking.execute(sql`set local transaction_read_only = on`)
      rows = await asking
        .selectDistinct({ id: sql<string | null>`found.id::text` })
        /* С новой строки: запрос бывает закончен комментарием. */
        .from(sql`(${find.getSQL()}\n) as found`)
        .orderBy(sql`1`)
        .limit(MAX_ROWS + 1)
      asking.rollback()
    })
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error
  }
  if (rows.length > MAX_ROWS) throw new Error(`строк больше ${MAX_ROWS}`)
  return rows.map(({ id }) => {
    if (id === null || !KEY.test(id)) throw new Error('в колонке `id` не ключ строки')
    return id
  })
}

async function ask(tx: Transaction, name: string, { says, find, except = {} }: Check): Promise<Answer> {
  try {
    const found = new Set(await idsOf(tx, find))
    const excepted = new Set(Object.keys(except))
    return { name, says, ids: [...found.difference(excepted)], unneeded: [...excepted.difference(found)] }
  } catch (error) {
    return { name, says, ids: [], unneeded: [], failure: reasonOf(error) }
  }
}

export async function askAll(tx: Transaction, { checks, deadlineMs = 10_000 }: ChecksOptions): Promise<Answer[]> {
  await tx.execute(sql`select set_config('statement_timeout', ${String(deadlineMs)}, true)`)
  /* `fromAsync` задаёт следующий, когда отвечен предыдущий. */
  return Array.fromAsync(Object.entries(checks), ([name, check]) => ask(tx, name, check))
}

/** Задаёт вопросы и отдаёт ответы: ничего не пишет ни в базу, ни в журнал. Для теста и для копии данных. */
export const askChecks = (options: ChecksOptions): Promise<Answer[]> =>
  options.db.transaction((tx) => askAll(tx, options))
