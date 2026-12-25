/** Test stand coordinates: in the lane Postgres and Redis addresses come from `HOSTSTACK_*`, outside it, fallback values. */
export interface StackAddress {
  port: number
  /** Address of the preview server: `http://127.0.0.1:<port>`. */
  host: string
  /** Prefix of test DB names. On teardown the lane deletes everything starting with it; a suite's own DB is named `<dbBase>_w92`. */
  dbBase: string
  /** DB of the preview server: `<dbBase>_w1`. */
  dbName: string
  postgresUrl: string
  postgresUrlFor: (database: string) => string
  redis: { host: string; port: number; password: string; db: number }
}

function numberFromEnv(key: string, fallback: number): number {
  const raw = process.env[key]?.trim() ?? ''
  if (raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value)) throw new Error(`${key}=${raw} — ожидалось целое число`)
  return value
}

export function stackAddress(port: number, fallbackDbBase: string): StackAddress {
  const { HOSTSTACK_DB_BASE, HOSTSTACK_DB_HOST, HOSTSTACK_DB_USER, HOSTSTACK_DB_PASSWORD } = process.env
  const dbBase = HOSTSTACK_DB_BASE ?? fallbackDbBase
  const dbName = `${dbBase}_w1`
  const password = HOSTSTACK_DB_PASSWORD ? `:${encodeURIComponent(HOSTSTACK_DB_PASSWORD)}` : ''
  const auth = `${encodeURIComponent(HOSTSTACK_DB_USER ?? 'postgres')}${password}`
  const server = `${HOSTSTACK_DB_HOST ?? '127.0.0.1'}:${numberFromEnv('HOSTSTACK_DB_PORT', 5432)}`
  const postgresUrlFor = (database: string): string => `postgresql://${auth}@${server}/${database}`

  return {
    port,
    host: `http://127.0.0.1:${port}`,
    dbBase,
    dbName,
    postgresUrl: postgresUrlFor(dbName),
    postgresUrlFor,
    redis: {
      host: process.env.HOSTSTACK_REDIS_HOST ?? '127.0.0.1',
      port: numberFromEnv('HOSTSTACK_REDIS_PORT', 6379),
      password: process.env.HOSTSTACK_REDIS_PASSWORD ?? '',
      /* The database next to the dev server's one. Must not exceed 15: Redis has 16,
         and on a nonexistent one the client silently stays in database 0. */
      db: numberFromEnv('HOSTSTACK_REDIS_DB_BASE', 14) + 1,
    },
  }
}
