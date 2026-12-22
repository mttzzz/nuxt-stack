import type { SQL } from 'bun'
import { fromBunSql } from 'pg-boss'

import { isTransientPgError } from '../postgres/transient.ts'
import { logger } from './logging.ts'

/* СРОК ЗАПРОСА ШИНЫ. Сеть до пулера умирает и молча, без FIN и RST: погиб узел, переехала виртуальная машина. Ответа на таком
   соединении ядро ждёт около 16 минут, а соединений у шины три, поэтому опрос, расписания и итоги задач встают все разом — без единой
   ошибки и при зелёной пробе готовности. */

/** Столько же ждёт клиент приложения. Сам pg-boss считает медленным запрос дольше 30 секунд. */
export const DEADLINE_MS = 60_000

/* Обслуживание — сценарии `BEGIN … COMMIT` (подсчёт очередей, чистка) и перестройка индексов — длится тем дольше, чем больше
   таблица, а перестройка ждёт ещё и чужих транзакций: с общим сроком оно могло бы не закончиться никогда. Срок у него вдесятеро
   больше, но мёртвое соединение отпустит и его намного раньше: пул закроет срок соседнего опроса. */
const MAINTENANCE = /^\s*(?:BEGIN\b|(?:REINDEX|DROP) INDEX CONCURRENTLY\b)/iu
const MAINTENANCE_FACTOR = 10

/* Запись итога задач. Не записался итог выполненной — pg-boss объявит её проваленной, и она пойдёт второй раз, а сам он повторяет запись
   чуть больше секунды и отказа в соединении от Bun не узнаёт: перезапуск пулера длиннее. Повтор безопасен: запись огорожена номером
   попытки. Остальным запросам отказ нужен сразу: опрос придёт снова, а отправителя ждёт человек. */
const RESULTS = /\bretry_count int, output jsonb\b/u
const RESULTS_RETRY_MS = 500

type PgBossDatabase = ReturnType<typeof fromBunSql>

export interface BusDatabase extends PgBossDatabase {
  /** Закрывает соединения, и новых больше не будет. Запросы в работе ждёт не дольше `timeoutSeconds`; второй вызов с нулём
   *  обрывает и ожидание первого. */
  close: (timeoutSeconds: number) => Promise<void>
}

/** База шины для pg-boss поверх сменного пула; пул открывает первый запрос.
 *
 *  Запрос, не ответивший в срок, рвёт пул целиком: медленное соединение от мёртвого не отличить, а соседние — в той же сети.
 *  Отказывают и все, кто ждал на старом пуле, с кодом обрыва соединения: опрос pg-boss повторит сам, а новый пул откроет следующий
 *  запрос. Запись итога повторяется здесь же, ещё один такой же срок. */
export function openBusDatabase(open: () => SQL, deadlineMs = DEADLINE_MS): BusDatabase {
  let current: { sql: SQL; db: PgBossDatabase } | undefined
  let closed = false

  function connect(): { sql: SQL; db: PgBossDatabase } {
    const sql = open()
    return { sql, db: fromBunSql(sql) }
  }

  const runOnce: PgBossDatabase['executeSql'] = async (text, values) => {
    if (closed) {
      throw Object.assign(new Error('соединения шины закрыты'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
    }
    const pool = (current ??= connect())
    const limitMs = MAINTENANCE.test(text) ? deadlineMs * MAINTENANCE_FACTOR : deadlineMs
    const timer = setTimeout(() => {
      /* Срок выходит сразу у нескольких запросов, а меняется пул один раз. */
      if (current !== pool) return
      current = undefined
      logger.info('база не ответила в срок, соединения шины открываются заново', { limitMs })
      void pool.sql.close({ timeout: 0 }).catch(() => undefined)
    }, limitMs)
    try {
      return await pool.db.executeSql(text, values)
    } finally {
      clearTimeout(timer)
    }
  }

  async function runUntil(
    retryUntil: number,
    ...query: Parameters<PgBossDatabase['executeSql']>
  ): ReturnType<PgBossDatabase['executeSql']> {
    try {
      return await runOnce(...query)
    } catch (error) {
      if (closed || performance.now() >= retryUntil || !isTransientPgError(error)) throw error
      await Bun.sleep(RESULTS_RETRY_MS)
      return runUntil(retryUntil, ...query)
    }
  }

  return {
    executeSql: (text, values) =>
      RESULTS.test(text) ? runUntil(performance.now() + deadlineMs, text, values) : runOnce(text, values),
    async close(timeoutSeconds) {
      closed = true
      await current?.sql.close({ timeout: timeoutSeconds })
    },
  }
}
