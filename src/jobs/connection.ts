import type { SQL } from 'bun'

/* A leaf without pg-boss and the logger: both the bus and the migrator's probe use the pool, and the
   migrator bundle must not pull in Sentry because of it. */

/** The pg-boss schema in the application database: the migrator installs it, the bus waits for it. */
export const PGBOSS_SCHEMA_NAME = 'pgboss'

/** The bus pool: its own, because pg-boss has no adapter for postgres.js, only for Bun.SQL. The first query opens the connection.
 *  The caller closes the pool, and only after the bus is stopped: the outcome of a running job is written through it too. */
export function openBusPool(url: string, name: string): SQL {
  return new Bun.SQL(url, {
    /* Every bus step is one statement or one transaction without nested queries: connections have no reason to wait for each other. */
    max: 3,
    /* After every transaction the pooler hands the server connection to another client: a named prepared statement would stay there. */
    prepare: false,
    idleTimeout: 600,
    connectionTimeout: 10,
    /* The name makes the bus visible in `pg_stat_activity` and in the pooler's `SHOW CLIENTS`. `maxLifetime` is not set: the
       pooler rotates connections. */
    connection: { application_name: `${name}:pgboss` },
  })
}
