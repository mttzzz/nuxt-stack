import type { SQL } from 'bun'

/* Лист без pg-boss и логгера: пул берёт и шина, и проба мигратора, а бандл мигратора не должен тянуть за ним Sentry. */

/** Схема pg-boss в базе приложения: мигратор её ставит, шина ждёт. */
export const PGBOSS_SCHEMA_NAME = 'pgboss'

/** Пул шины: свой, потому что к postgres.js у pg-boss адаптера нет, только к Bun.SQL. Соединение открывает первый запрос.
 *  Закрывает пул вызывающий, и только после остановки шины: итог идущей задачи пишется через него же. */
export function openBusPool(url: string, name: string): SQL {
  return new Bun.SQL(url, {
    /* Каждый шаг шины — один оператор или одна транзакция без вложенных запросов: ждать друг друга соединениям незачем. */
    max: 3,
    /* После каждой транзакции пулер отдаёт серверное соединение другому клиенту: именованный prepared statement остался бы там. */
    prepare: false,
    idleTimeout: 600,
    connectionTimeout: 10,
    /* По имени шину видно в `pg_stat_activity` и в `SHOW CLIENTS` пулера. `maxLifetime` не задан: соединения ротирует пулер. */
    connection: { application_name: `${name}:pgboss` },
  })
}
