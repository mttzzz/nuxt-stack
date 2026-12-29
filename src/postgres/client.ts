import postgres from 'postgres'

import { inOneTrip } from './one-trip.ts'

export interface PostgresClientOptions<Types extends Record<string, postgres.PostgresType>> {
  /** Name in `pg_stat_activity`: it shows whose connections these are. */
  applicationName: string
  /** Defaults to `POSTGRES_URL`. */
  url?: string | undefined
  max?: number
  idleTimeoutSeconds?: number
  /** Query deadline including the wait for a connection; past it: cancellation and a `QUERY_TIMEOUT` error. */
  queryTimeoutSeconds?: number
  /** Custom postgres.js type parsers. */
  types?: Types
}

/** postgres.js pool for an app behind PgBouncer in transaction mode. The first query opens a connection, not the call. */
export function createPostgresClient<Types extends Record<string, postgres.PostgresType> = {}>({
  applicationName,
  url = process.env.POSTGRES_URL,
  max = 10,
  idleTimeoutSeconds = 600,
  queryTimeoutSeconds = 60,
  types,
}: PostgresClientOptions<Types>) {
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  const client = postgres(url, {
    max,
    /* After every transaction the pooler hands the server connection to another client: a named prepared statement would stay there. */
    prepare: false,
    /* An idle client holds no server connection, while a new one costs TLS and SCRAM: with a short idle timeout
       the first request after every pause would pay for them. */
    idle_timeout: idleTimeoutSeconds,
    max_lifetime: 30 * 60,
    /* The library's formula and jitter, but the pause ceiling is 2 s instead of 20: otherwise after a long pooler
       outage the app would not see for another 10–20 s that the database is back. */
    backoff: (retries: number) => (0.5 + Math.random() / 2) * Math.min(3 ** retries / 100, 2),
    /* A connection that died without an RST would hold a query for up to ~15 minutes of TCP retransmits. */
    query_timeout: queryTimeoutSeconds,
    /* One statement at a time on a connection, the others wait in the pool. The driver sends up to a hundred ahead: such a one can no longer be
       taken back when its deadline comes, so a write is stored after its caller was told `QUERY_TIMEOUT`, and it waits behind a slow neighbour
       while another connection is free. */
    max_pipeline: 1,
    connection: { application_name: applicationName },
    onnotice: () => {},
    types,
  })
  return inOneTrip(client)
}
