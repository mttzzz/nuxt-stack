import postgres from 'postgres'

export interface PostgresClientOptions<Types extends Record<string, postgres.PostgresType>> {
  /** Имя в `pg_stat_activity`: по нему видно, чьи это соединения. */
  applicationName: string
  /** По умолчанию — `POSTGRES_URL`. */
  url?: string | undefined
  max?: number
  idleTimeoutSeconds?: number
  /** Срок запроса вместе с ожиданием соединения; дольше — отмена и ошибка `QUERY_TIMEOUT`. */
  queryTimeoutSeconds?: number
  /** Свои парсеры типов postgres.js. */
  types?: Types
}

/** Пул postgres.js для приложения за PgBouncer в режиме transaction. Соединение открывает первый запрос, а не вызов. */
export function createPostgresClient<Types extends Record<string, postgres.PostgresType> = {}>({
  applicationName,
  url = process.env.POSTGRES_URL,
  max = 10,
  idleTimeoutSeconds = 600,
  queryTimeoutSeconds = 60,
  types,
}: PostgresClientOptions<Types>) {
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  return postgres(url, {
    max,
    /* После каждой транзакции пулер отдаёт серверное соединение другому клиенту: именованный prepared statement остался бы там. */
    prepare: false,
    /* Простаивающий клиент серверного соединения не держит, а новое стоит TLS и SCRAM: с коротким простоем их платил бы первый
       запрос после каждой паузы. */
    idle_timeout: idleTimeoutSeconds,
    max_lifetime: 30 * 60,
    /* Форма и джиттер библиотеки, но потолок паузы 2 с вместо 20: иначе после долгого отказа пулера приложение ещё 10–20 с не видит,
       что база вернулась. */
    backoff: (retries: number) => (0.5 + Math.random() / 2) * Math.min(3 ** retries / 100, 2),
    /* Соединение, умершее без RST, держало бы запрос до ~15 минут TCP-ретрансмитов. */
    query_timeout: queryTimeoutSeconds,
    connection: { application_name: applicationName },
    onnotice: () => {},
    types,
  })
}
