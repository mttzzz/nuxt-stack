/** Координаты стенда: в дорожке адреса Postgres и Redis приходят из `HOSTSTACK_*`, вне её — запасные значения. */
export interface StackAddress {
  port: number
  /** Адрес preview-сервера: `http://127.0.0.1:<port>`. */
  host: string
  /** Начало имён тестовых БД. Дорожка при сносе удаляет всё, что начинается с него, — своя БД набора называется `<dbBase>_w92`. */
  dbBase: string
  /** БД preview-сервера: `<dbBase>_w1`. */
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
      /* База рядом с базой dev-сервера. Больше 15 нельзя: у Redis их 16, и на несуществующей клиент молча остаётся в нулевой. */
      db: numberFromEnv('HOSTSTACK_REDIS_DB_BASE', 14) + 1,
    },
  }
}
