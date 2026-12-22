import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { readEnvTest } from '../env.ts'
import { stackAddress, type StackAddress } from './address.ts'
import { SERVER_ENTRY, testBuild } from './build.ts'
import { ensureDatabase } from './database.ts'
import { checkHealth, type Health, READINESS_PATH } from './health.ts'
import { isBrowser, isPreview, isTestServer, terminate } from './processes.ts'

export type { StackAddress } from './address.ts'

const START_TIMEOUT_MS = 90_000

/** Проверка перед прогоном: чего не хватает тестам (строка) или ничего. Получает окружение preview-сервера. */
export type ReadinessCheck = (env: Record<string, string>) => Promise<string | undefined>

export interface TestStackOptions {
  /** Порт preview-сервера; у каждого проекта свой. */
  port: number
  /** Начало имён тестовых БД вне дорожки; в дорожке его задаёт `HOSTSTACK_DB_BASE`. */
  dbBase: string
  /** Мигратор проекта — тот же, что у Job выкатки: `['bun', 'scripts/migrate-prod.ts']`. Адрес БД получает в `POSTGRES_URL`. */
  migrate: readonly [string, ...string[]]
  /** Проба готовности. Обязана отвечать JSON; у ручки по умолчанию ждём ещё и `status: "ready"`. */
  healthPath?: string
  /** Файлы и каталоги, от которых зависит сборка, сверх обычных для Nuxt. */
  buildInputs?: readonly string[]
  /** Ключи, которым нужны настоящие значения из окружения вместо `.env.test`. */
  envWhitelist?: readonly string[]
  /** Переменные сборки, мигратора и сервера сверх `.env.test`. */
  env?: (address: StackAddress) => Record<string, string>
  /** После миграций и перед стартом сервера: очереди, роли, ключи. Вернёт переменные — их получит этот запуск сервера. */
  prepare?: (address: StackAddress) => Promise<Record<string, string> | void>
  readiness?: readonly ReadinessCheck[]
}

export interface TestStack extends StackAddress {
  /**
   * Окружение, в котором стенд собирает, мигрирует и держит сервер: `.env.test` и адреса стенда. Из окружения процесса — только системные
   * ключи и `envWhitelist`: настоящим секретам и базе dev-сервера в тестах не место.
   */
  previewEnv: () => Record<string, string>
  /** Создаёт БД рядом с тестовой, если её нет, и возвращает её адрес. Имя начинают с `dbBase`. */
  ensureDb: (name: string) => Promise<string>
  /** Для прелоада и Playwright `globalSetup`: на порту отвечает именно текущая сборка, и соседи по дорожке живы. */
  assertReady: () => Promise<void>
  /** `nuxt-stack test:server`: собирает, мигрирует и держит сервер, пока его не погасят. */
  serve: () => Promise<void>
  /** `nuxt-stack test:down`: гасит сервер тестов и браузеры, в том числе осиротевшие. */
  down: () => Promise<void>
}

function log(line: string): void {
  console.log(`[test:server] ${line}`)
}

const SYSTEM_KEYS = ['PATH', 'HOME', 'USER', 'SHELL', 'LANG', 'LC_ALL', 'TERM', 'TZ']

function pickEnv(keys: readonly string[]): Record<string, string> {
  const picked: Record<string, string> = {}
  for (const key of keys) {
    const value = process.env[key]
    if (value) picked[key] = value
  }
  return picked
}

/* Дорожка передаёт серверу адреса своих соседей (хранилище) одним JSON. */
function laneServerEnv(): Record<string, string> {
  const env: Record<string, string> = JSON.parse(process.env.HOSTSTACK_SERVER_ENV_JSON || '{}')
  return env
}

/** Сосед по дорожке с пробой здоровья. Сон дорожки гасит его, а `lane exec` будит не всех: без проверки тесты падали бы вразнобой. */
export function laneService(name: string, urlKey: string, healthPath = '/health'): ReadinessCheck {
  return async (env) => {
    const url = env[urlKey]
    if (!url) return `${name}: ${urlKey} не задан в .env.test`
    try {
      const { ok, status } = await fetch(`${url}${healthPath}`, { signal: AbortSignal.timeout(5_000) })
      return ok ? undefined : `${name} на ${url} ответил ${status} на ${healthPath}`
    } catch {
      return `${name} не отвечает на ${url} — после сна дорожки его возвращает только lane up`
    }
  }
}

/** Браузеры Playwright, оставшиеся после прогона: упавший прогон их не гасит, а держат они полгигабайта. Для `globalTeardown`. */
export async function killBrowsers(): Promise<void> {
  await terminate(process.cwd(), isBrowser)
}

/** Стенд тестов: один preview-сервер прод-сборки и одна БД на все наборы. Изоляция — по данным, а не по воркерам. */
export function defineTestStack(options: TestStackOptions): TestStack {
  const root = process.cwd()
  const address = stackAddress(options.port, options.dbBase)
  const { healthPath = READINESS_PATH, envWhitelist = [], buildInputs = [], readiness = [] } = options

  const health = (): Promise<Health> => checkHealth(root, address.host, healthPath)

  const previewEnv = (): Record<string, string> => ({
    ...pickEnv(SYSTEM_KEYS),
    ...readEnvTest(root),
    ...pickEnv(envWhitelist),
    ...laneServerEnv(),
    PORT: String(options.port),
    POSTGRES_URL: address.postgresUrl,
    NUXT_REDIS_HOST: address.redis.host,
    NUXT_REDIS_PORT: String(address.redis.port),
    NUXT_REDIS_PASSWORD: address.redis.password,
    NUXT_REDIS_DB: String(address.redis.db),
    NUXT_TEST_MODE: '1',
    BETTER_AUTH_URL: address.host,
    SENTRY_DISABLED: '1',
    SENTRY_DSN: '',
    NODE_ENV: 'test',
    NO_COLOR: '1',
    ...options.env?.(address),
  })

  const ensureDb = async (name: string): Promise<string> => {
    await ensureDatabase(address.postgresUrlFor('postgres'), name)
    return address.postgresUrlFor(name)
  }

  function startPreview(extraEnv: Record<string, string>): void {
    let stopping = false
    const server = spawn('bun', ['run', SERVER_ENTRY], {
      cwd: root,
      env: { ...previewEnv(), ...extraEnv },
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    server.on('exit', (code, signal) => {
      if (!stopping) log(`сервер завершился сам: код ${code}, сигнал ${signal}`)
      process.exit(stopping ? 0 : (code ?? 1))
    })
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.on(signal, () => {
        stopping = true
        server.kill('SIGTERM')
      })
    }
    process.on('exit', () => server.kill('SIGKILL'))
  }

  async function waitUntilReady(): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- опрос до готовности
      const answer = await health()
      if (answer.state === 'ready') return
      if (answer.state === 'broken' || Date.now() > deadline) throw new Error(answer.problem)
      // oxlint-disable-next-line no-await-in-loop -- пауза опроса
      await delay(200)
    }
  }

  return {
    ...address,
    previewEnv,
    ensureDb,

    async assertReady() {
      const answer = await health()
      if (answer.state !== 'ready') throw new Error(answer.problem)
      const env = previewEnv()
      const checks = await Promise.all(readiness.map((check) => check(env)))
      const problems = checks.filter((problem) => problem !== undefined)
      if (problems.length > 0) throw new Error(problems.join('\n'))
    },

    async serve() {
      if (!existsSync(join(root, '.env.test'))) throw new Error('Нет .env.test: значения для тестов берутся из него')
      const env = previewEnv()

      const build = testBuild(root, buildInputs)
      if (build.stale === undefined) {
        log('сборка актуальна')
      } else {
        /* Живой сервер прошлой сборки продолжил бы отдавать свой HTML, а его чанки с диска ушли бы. */
        if ((await health()).state !== 'absent') {
          throw new Error(`${build.stale}, а порт ${options.port} занят прежним сервером: сначала bun run test:down`)
        }
        log(`собираю: ${build.stale}`)
        /* Как у выкатки. С `test` Nuxt собрал бы другое: один и тот же `buildId` у всех сборок, без защиты импортов и без правил
           маршрутов в браузере. */
        build.run({ ...env, NODE_ENV: 'production' })
      }

      log(`БД ${address.dbName}`)
      await ensureDb(address.dbName)
      /* Без кэша: база живёт с дорожкой, а файл кэша — с чекаутом, и переживший её кэш отдал бы пустую базу. На накатанной БД
         мигратор ничего не делает. */
      const [command, ...args] = options.migrate
      const { status } = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' })
      if (status !== 0) throw new Error(`${options.migrate.join(' ')} упал с кодом ${status}`)

      if ((await health()).state === 'absent') startPreview((await options.prepare?.(address)) ?? {})
      await waitUntilReady()
      console.log(`preview ready on :${options.port}`)
      /* Когда сервер уже стоял, держать процесс больше нечем, а вечный `await` верхнего уровня Bun прерывает кодом 13. */
      setInterval(() => {}, 60_000)
    },

    async down() {
      await terminate(root, (argv) => isTestServer(argv) || isPreview(argv) || isBrowser(argv))
      console.log('[test:down] сервер тестов и браузеры сняты')
    },
  }
}
