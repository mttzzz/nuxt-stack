import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate as applyDrizzle } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

/* Мигратор: Job выкатки до обновления подов, накат дорожки и тест-стека. Бандлится `bun build --target=bun` в один файл.
   pg-boss здесь не упоминается, иначе проект без него не собрался бы: его схему ставит шаг `./jobs/migrate`. */

type Log = (line: string) => void

export interface MigrationStep {
  /** Приставка строк шага в журнале. */
  name: string
  /** До миграций: исключение останавливает выкатку раньше, чем изменилась хоть одна таблица. */
  before?: (url: string, log: Log) => Promise<void>
  /** После миграций. Клиент — одно соединение, транзакции шаг открывает сам. */
  run: (client: postgres.Sql, log: Log) => Promise<void>
}

export interface MigrateOptions {
  /** По умолчанию `POSTGRES_URL`. */
  url?: string
  /** Каталог миграций drizzle относительно рабочего, по умолчанию `./drizzle`. */
  drizzleFolder?: string
  steps?: readonly MigrationStep[]
  /** Когда лок уже отпущен: сиды и прочее, чему не страшен параллельный прогон. */
  after?: (client: postgres.Sql, log: Log) => Promise<void>
  /** Ключ advisory-лока: целое, отличное от прочих локов этой базы. */
  lockKey?: number
  log?: Log
}

const connect = (url: string): postgres.Sql => postgres(url, { max: 1, prepare: false, onnotice: () => {} })

const writeLine: Log = (line) => {
  process.stdout.write(`${line}\n`)
}

/** Приводит базу к состоянию кода под одним локом: `before` шагов, миграции drizzle, `run` шагов; затем `after`.
 *
 *  Лок нужен, потому что мигратор drizzle своего не берёт: Job упавшей выкатки, ещё доживающий свой под, и Job следующей
 *  применили бы один SQL дважды. */
export async function migrate({
  url = process.env.POSTGRES_URL,
  drizzleFolder = './drizzle',
  steps = [],
  after,
  lockKey = 7_020_261_126,
  log: write = writeLine,
}: MigrateOptions = {}): Promise<void> {
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  const log: Log = (line) => write(`[migrate] ${line}`)
  const logOf =
    (step: MigrationStep): Log =>
    (line) =>
      log(`${step.name}: ${line}`)

  /* Лок держит открытая транзакция, а миграции открывают свои, поэтому соединений два. */
  const lockClient = connect(url)
  const client = connect(url)
  try {
    await lockClient.begin(async (sql) => {
      /* Лок транзакционный: сессионный под PgBouncer в режиме transaction пережил бы клиента на серверном соединении, и
         следующий мигратор ждал бы его вечно. Запрос без параметров идёт простым протоколом: портал запроса с параметром держит
         снапшот до конца транзакции, и `CREATE INDEX CONCURRENTLY` на соседнем соединении ждал бы собственный мигратор. */
      const [attempt] = await sql.unsafe<Array<{ locked: boolean }>>(
        `select pg_try_advisory_xact_lock(${String(lockKey)}) as locked`,
      )
      if (attempt?.locked !== true) {
        log('базу уже мигрирует другой процесс, жду его')
        await sql.unsafe(`select pg_advisory_xact_lock(${String(lockKey)})`)
      }

      /* `fromAsync` начинает следующий шаг, когда закончен предыдущий. */
      await Array.fromAsync(steps, (step) => step.before?.(url, logOf(step)))
      await applyDrizzle(drizzle({ client }), { migrationsFolder: drizzleFolder })
      log('миграции drizzle применены')
      await Array.fromAsync(steps, (step) => step.run(client, logOf(step)))
    })
    await after?.(client, log)
  } finally {
    await Promise.all([lockClient.end({ timeout: 5 }), client.end({ timeout: 5 })])
  }
}
