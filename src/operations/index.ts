/* КЛЮЧ ОПЕРАЦИИ НА СЕРВЕРЕ. Браузер сам переотправляет POST, и человек повторяет после «неизвестно, выполнилось ли»: повтор
   обязан получить исход первой попытки, а не выполнить работу второй раз. Строка `(userId, маршрут, ключ)` занимается до работы
   отдельной короткой транзакцией, поэтому на чужие API соединение с базой не держится, а повтор на другом поде находит её. */

import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import { and, type AnyRelations, eq, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { HTTPError } from 'nitro/h3'

import { createAppError } from '../errors/server.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { EXPIRED, withDeadline } from '../server/deadline.ts'
import { KEY_HEADER, OUTCOME_HEADER } from './headers.ts'
import { operations, type Refusal } from './schema.ts'

const logger = createLogger('operations')

/* Ключ идёт в первичный ключ таблицы. */
const MAX_KEY_LENGTH = 200
const WAIT_MS = 30_000
const HEARTBEAT_MS = 3_000
/* Пять пропущенных ударов: занятый цикл событий или очередь в пуле не должны выдать живую попытку за мёртвую. */
const STALE_SECONDS = 15
const SWEEP_EVERY_MS = 60_000

/** База drizzle поверх postgres.js или Bun.SQL. */
export type OperationsDatabase = Pick<
  PgAsyncDatabase<PgQueryResultHKT, AnyRelations>,
  'execute' | 'insert' | 'select' | 'transaction' | 'update'
>

type TransactionOf<Db extends OperationsDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Всё, что ключу нужно от события: подходят событие h3, событие `nuxt/server` и собранное руками в тесте. */
export interface OperationEvent {
  readonly req: { readonly method: string; readonly url: string; readonly headers: Headers }
  readonly url?: URL
  readonly res: { readonly headers: Headers; readonly errHeaders?: Headers }
}

interface RequestOptions {
  userId: string
  /** Тело, которое прочла ручка: тот же ключ с другим — 409. Загрузке (multipart) не нужно, у неё сверяется `content-length`. */
  body?: unknown
  /** Сколько повтор ждёт первую попытку, по умолчанию 30 секунд. */
  waitMs?: number
}

/* Без `reply` в базе только «сделано», и ответом служит то, что вернул `run`. С `reply` хранится это значение, а ответ каждый раз
   собирает `reply`. */
type Reply<Ref, T> = (ref: Ref) => T | Promise<T>

export interface RunOnce {
  <Ref, T>(
    event: OperationEvent,
    options: RequestOptions & { run: () => Promise<Ref>; reply: Reply<Ref, T> },
  ): Promise<T>
  <T>(event: OperationEvent, options: RequestOptions & { run: () => Promise<T> }): Promise<T>
}

export interface RunOnceInTransaction<Tx> {
  <Ref, T>(
    event: OperationEvent,
    options: RequestOptions & { run: (tx: Tx) => Promise<Ref>; reply: Reply<Ref, T> },
  ): Promise<T>
  <T>(event: OperationEvent, options: RequestOptions & { run: (tx: Tx) => Promise<T> }): Promise<T>
}

export interface ReplayOperation {
  <Ref, T>(
    event: OperationEvent,
    options: { userId: string; reply: Reply<Ref, T>; waitMs?: number },
  ): Promise<T | undefined>
  <T = unknown>(event: OperationEvent, options: { userId: string; waitMs?: number }): Promise<T | undefined>
}

export interface Operations<Db extends OperationsDatabase> {
  /** `run` один раз на ключ. Без ключа — `run` и `reply` подряд. */
  runOnce: RunOnce
  /** Работа только в своей базе: строка ключа и она в одной транзакции, поэтому неизвестного исхода не бывает. */
  runOnceInTransaction: RunOnceInTransaction<TransactionOf<Db>>
  /** Исход занятого ключа до чтения тела и своей очереди; `undefined` — ключ свободен или его нет. */
  replayOperation: ReplayOperation
}

/* Отказ, после которого ключ отработал: с ним повтор получил бы то же самое. Всё без этой пометки вкладка повторяет прежним ключом —
   503 сессии, лимит, сбой базы: первая попытка могла уже сделать работу. Помечается ответ, а не ошибка: сама ошибка, её группа в
   Sentry и `cause` остаются как есть. */
function asOutcome<E>(event: OperationEvent, error: E): E {
  /* В собранном сервере `errHeaders` есть всегда, и у события `nuxt/server` тоже: его тип о них молчит. */
  const { errHeaders, headers } = event.res
  ;(errHeaders ?? headers).set(OUTCOME_HEADER, 'final')
  return error
}

/** Ключ операции запроса: свой сервис, идемпотентный по id, может взять его же. */
export function operationKey(event: OperationEvent): string | undefined {
  const key = event.req.headers.get(KEY_HEADER)
  if (!key) return undefined
  if (key.length > MAX_KEY_LENGTH) {
    throw asOutcome(
      event,
      createAppError({ statusCode: 400, message: 'Негодный ключ операции', code: 'OPERATION_KEY_INVALID' }),
    )
  }
  return key
}

const conflict = (code: string, message: string) => createAppError({ statusCode: 409, code, message })
const stillRunning = () => conflict('OPERATION_RUNNING', 'Это действие ещё выполняется, подождите')
const outcomeUnknown = () =>
  conflict('OPERATION_UNKNOWN', 'Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять')

function refusalOf(error: unknown): Refusal {
  if (HTTPError.isError(error) && !error.unhandled) {
    const { data } = error
    const code = typeof data === 'object' && data !== null && 'code' in data ? data.code : undefined
    return { status: error.status, message: error.message, ...(typeof code === 'string' && { code }) }
  }
  /* Сбой кода или чужого API: его текст не для человека и в базу не пишется. */
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Произошла внутренняя ошибка. Попробуйте позже.' }
}

const replayed = ({ status, message, code }: Refusal) =>
  createAppError({ statusCode: status, message, ...(code !== undefined && { code }) })

interface Row {
  userId: string
  route: string
  key: string
}

/* Маршрут — метод и адрес как есть: один ключ на двух разных записях — два разных действия. */
function rowOf(event: OperationEvent, userId: string, key: string): Row {
  const { pathname, search } = event.url ?? new URL(event.req.url)
  return { userId, route: `${event.req.method} ${pathname}${search}`, key }
}

const idOf = ({ userId, route, key }: Row): string => JSON.stringify([userId, route, key])

const matching = ({ userId, route, key }: Row) =>
  and(eq(operations.userId, userId), eq(operations.route, route), eq(operations.key, key))

/* Чем тело одного запроса отличается от другого. */
interface Print {
  bodyLength: number | null
  boundaryLength: number
  bodyHash: string | null
}

function printOf(event: OperationEvent, body: unknown): Print {
  const { headers } = event.req
  const length = headers.get('content-length')
  const boundary = /boundary="?(?<boundary>[^";]+)/u.exec(headers.get('content-type') ?? '')?.groups?.boundary
  return {
    /* Тело названо ручкой — сверяется оно: в настоящем бывает секрет, а длина о нём рассказала бы. */
    bodyLength: length === null || body !== undefined ? null : Number(length),
    boundaryLength: boundary?.length ?? 0,
    bodyHash: body === undefined ? null : createHash('sha256').update(JSON.stringify(body)).digest('hex'),
  }
}

/* Firefox собирает разделитель multipart каждый раз новый и не всегда той же длины: тогда длины тел сравнивать нечего. */
function isOtherBody(stored: Print, sent: Print): boolean {
  if (stored.bodyHash !== null && sent.bodyHash !== null && stored.bodyHash !== sent.bodyHash) return true
  if (stored.boundaryLength !== sent.boundaryLength) return false
  return stored.bodyLength !== null && sent.bodyLength !== null && stored.bodyLength !== sent.bodyLength
}

/* `false` — ключ уже занят. Вставка в чужую незакоммиченную строку ждёт конца той транзакции. */
async function claim(db: Pick<OperationsDatabase, 'insert'>, row: Row, print: Print): Promise<boolean> {
  const inserted = await db
    .insert(operations)
    .values({ ...row, ...print, state: 'running' })
    .onConflictDoNothing()
    .returning({ key: operations.key })
  return inserted.length > 0
}

/* Внутри типы ответа не различаются: их держат подписи `RunOnce` и соседних. */
interface Call {
  userId: string
  body?: unknown
  waitMs?: number
  reply?: (ref: unknown) => unknown
}

/* Что хранится от `run` у ручки с `reply`. `reply` первой попытки получает то же самое, что получит повтор. */
function roundTrip(ref: unknown): { ref?: unknown } {
  return JSON.parse(JSON.stringify({ ref }))
}

/* SQLSTATE: у postgres.js в `code`, у Bun.SQL в `errno`, drizzle заворачивает ошибку драйвера в `cause`. */
function isLockTimeout(error: unknown): boolean {
  let current = error
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (('code' in current && current.code === '55P03') || ('errno' in current && current.errno === '55P03'))
      return true
    current = current.cause
  }
  return false
}

/* Отказ `reply` нарочно («запись удалена») — тоже исход: работа за ключом сделана, и с ним он повторялся бы. Сбой и 5xx — нет:
   следующая попытка может и прочитать. */
async function answer(event: OperationEvent, reply: NonNullable<Call['reply']>, ref: unknown): Promise<unknown> {
  try {
    return await reply(ref)
  } catch (error) {
    throw HTTPError.isError(error) && !error.unhandled && error.status < 500 ? asOutcome(event, error) : error
  }
}

/**
 * Ключи операций в базе проекта; таблицу ставит `operationsSchema` из `/operations/migrate`.
 *
 *     export const { runOnce, runOnceInTransaction, replayOperation } = createOperations({ db })
 */
export function createOperations<Db extends OperationsDatabase>({ db }: { db: Db }): Operations<Db> {
  /* Попытки этого процесса: повтор берёт ответ отсюда, а без `reply` больше взять его негде. */
  const running = new Map<string, Promise<unknown>>()
  const inTransaction = new Map<string, Promise<unknown>>()
  let sweptAt = Number.NEGATIVE_INFINITY

  /* Строки живут сутки. Планировщика у пакета нет: чистит тот, кто занимает ключ, не чаще раза в минуту и не больше тысячи. */
  async function sweep(): Promise<void> {
    if (performance.now() - sweptAt < SWEEP_EVERY_MS) return
    sweptAt = performance.now()
    try {
      await db.execute(sql`
        delete from ${operations} where ctid = any(array(
          select ctid from ${operations} where ${operations.createdAt} < now() - interval '24 hours' limit 1000))`)
    } catch (error) {
      logger.warn('старые ключи операций не удалены', error)
    }
  }

  async function read(row: Row) {
    const [found] = await db
      .select({
        bodyLength: operations.bodyLength,
        boundaryLength: operations.boundaryLength,
        bodyHash: operations.bodyHash,
        state: operations.state,
        result: operations.result,
        failure: operations.failure,
        stale: sql<boolean>`${operations.heartbeatAt} < now() - make_interval(secs => ${STALE_SECONDS})`,
      })
      .from(operations)
      .where(matching(row))
    return found
  }

  /* Работа уже сделана или уже отказала: не записавшийся итог не повод ронять ответ. Повтор увидит замолчавшую попытку и получит
     «неизвестно». */
  async function save(row: Row, outcome: Partial<typeof operations.$inferInsert>): Promise<void> {
    try {
      await db.update(operations).set(outcome).where(matching(row))
    } catch (error) {
      logger.warn('итог операции не записан', error)
    }
  }

  /* Сорвавшийся `run` вне транзакции — записанный исход ключа, нарочный он или нет: повтор с ним получил бы только его. */
  async function execute(
    event: OperationEvent,
    row: Row,
    run: () => Promise<unknown>,
    keepRef: boolean,
  ): Promise<unknown> {
    const heartbeat = setInterval(() => {
      void db
        .update(operations)
        .set({ heartbeatAt: sql`now()` })
        .where(matching(row))
        .catch(() => undefined)
    }, HEARTBEAT_MS)
    try {
      let value: unknown
      try {
        value = await run()
      } catch (error) {
        await save(row, { state: 'failed', failure: refusalOf(error) })
        throw asOutcome(event, error)
      }
      const result = keepRef ? roundTrip(value) : undefined
      await save(row, { state: 'done', result })
      return result ? result.ref : value
    } finally {
      clearInterval(heartbeat)
    }
  }

  async function settled(
    event: OperationEvent,
    row: Row,
    attempt: Promise<unknown>,
    deadline: number,
  ): Promise<unknown> {
    let value: unknown
    try {
      value = await withDeadline(attempt, deadline - performance.now())
    } catch (error) {
      /* Исход ключа — только записанный отказ `run`: сбой после него работу не отменил. */
      const refusal = replayed(refusalOf(error))
      throw (await read(row))?.state === 'failed' ? asOutcome(event, refusal) : refusal
    }
    if (value === EXPIRED) throw stillRunning()
    return value
  }

  /* Ключ занят: исход решает первая попытка, повтор только дожидается его. */
  async function repeat(
    event: OperationEvent,
    row: Row,
    print: Print,
    { reply, waitMs = WAIT_MS }: Pick<Call, 'reply' | 'waitMs'>,
    sibling = running.get(idOf(row)),
  ): Promise<unknown> {
    const deadline = performance.now() + waitMs
    const poll = async (pause: number): Promise<unknown> => {
      const found = await read(row)
      /* Строку могла унести только суточная чистка. */
      if (!found) throw asOutcome(event, outcomeUnknown())
      if (isOtherBody(found, print)) {
        const reused = conflict('OPERATION_KEY_REUSED', 'Под этим ключом уже отправляли другие данные')
        /* Пока первая жива, ключ не отпускаем: с новым рядом с ней пошла бы вторая. */
        throw found.state === 'running' && !found.stale ? reused : asOutcome(event, reused)
      }
      const attempt = running.get(idOf(row)) ?? sibling
      if (attempt && (found.state === 'running' || !reply)) {
        const value = await settled(event, row, attempt, deadline)
        return reply ? answer(event, reply, value) : value
      }
      if (found.state === 'done') {
        if (reply) return answer(event, reply, found.result?.ref)
        throw asOutcome(event, conflict('OPERATION_DONE', 'Действие уже выполнено'))
      }
      if (found.state === 'failed') throw asOutcome(event, replayed(found.failure!))
      if (found.stale) throw asOutcome(event, outcomeUnknown())
      const left = deadline - performance.now()
      if (left <= 0) throw stillRunning()
      await sleep(Math.min(pause, left))
      return poll(Math.min(pause * 1.5, 1_000))
    }
    return poll(100)
  }

  async function runOnce(
    event: OperationEvent,
    { userId, body, waitMs, run, reply }: Call & { run: () => Promise<unknown> },
  ): Promise<unknown> {
    const key = operationKey(event)
    if (key === undefined) {
      const value = await run()
      return reply ? reply(value) : value
    }
    const row = rowOf(event, userId, key)
    const print = printOf(event, body)
    const id = idOf(row)
    const sibling = running.get(id)
    await sweep()
    if (!(await claim(db, row, print))) return repeat(event, row, print, { reply, waitMs }, sibling)

    const attempt = execute(event, row, run, reply !== undefined)
    running.set(id, attempt)
    void attempt.finally(() => running.delete(id)).catch(() => undefined)
    const value = await attempt
    return reply ? answer(event, reply, value) : value
  }

  /* Сорвавшийся `run` здесь ключ не отпускает: транзакция откатилась, и повтор с ним выполнит заново, а оборванный COMMIT мог и
     пройти. */
  async function runOnceInTransaction(
    event: OperationEvent,
    { userId, body, waitMs = WAIT_MS, run, reply }: Call & { run: (tx: TransactionOf<Db>) => Promise<unknown> },
  ): Promise<unknown> {
    const key = operationKey(event)
    if (key === undefined) {
      const value = await db.transaction((tx) => run(tx))
      return reply ? reply(value) : value
    }
    const row = rowOf(event, userId, key)
    const print = printOf(event, body)
    const id = idOf(row)
    const sibling = inTransaction.get(id)
    await sweep()

    const taken = Symbol('taken')
    const attempt = db.transaction(async (tx) => {
      /* Первый с этим ключом ещё в своей транзакции — вставка ждёт её конца на уникальном индексе и держит соединение пула.
         Откатился — ключ наш. */
      await tx.execute(sql`select set_config('lock_timeout', ${String(waitMs)}, true)`)
      const claimed = await claim(tx, row, print).catch((error: unknown) => {
        throw isLockTimeout(error) ? stillRunning() : error
      })
      if (!claimed) return taken
      /* Сроком ограничено только ожидание ключа, а не блокировки самой работы. */
      await tx.execute(sql`set local lock_timeout to default`)
      const value = await run(tx)
      const result = reply ? roundTrip(value) : undefined
      await tx.update(operations).set({ state: 'done', result }).where(matching(row))
      return result ? result.ref : value
    })
    if (!sibling) {
      inTransaction.set(id, attempt)
      void attempt.finally(() => inTransaction.delete(id)).catch(() => undefined)
    }
    const value = await attempt
    if (value !== taken) return reply ? answer(event, reply, value) : value

    if (!reply && sibling) {
      /* Его транзакция могла откатиться: тогда строка не его. */
      const first = await sibling.catch(() => taken)
      if (first !== taken) return first
    }
    return repeat(event, row, print, { reply, waitMs })
  }

  async function replayOperation(
    event: OperationEvent,
    { userId, reply, waitMs }: Pick<Call, 'userId' | 'reply' | 'waitMs'>,
  ): Promise<unknown> {
    const key = operationKey(event)
    if (key === undefined) return undefined
    const row = rowOf(event, userId, key)
    const sibling = running.get(idOf(row))
    if (!(await read(row))) return undefined
    return repeat(event, row, printOf(event, undefined), { reply, waitMs }, sibling)
  }

  return { runOnce, runOnceInTransaction, replayOperation }
}
