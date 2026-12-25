import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { readEnvTest } from '../env.ts'
import { stackAddress, type StackAddress } from './address.ts'
import { SERVER_ENTRY, testBuild } from './build.ts'
import { ensureDatabase } from './database.ts'
import { checkHealth, type Health, READINESS_PATH } from './health.ts'
import {
  execute,
  identify,
  isBrowser,
  isPreview,
  isStandBuild,
  isTestServer,
  processesOf,
  terminate,
} from './processes.ts'
import {
  acceptedStand,
  currentRun,
  exclusively,
  hasWaited,
  heldStandOf,
  liveRuns,
  register,
  setWaited,
  STAND_LOG,
  standFailure,
  startHolder,
  stopAfterRuns,
  timing,
} from './runs.ts'

export type { StackAddress } from './address.ts'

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
  /**
   * Для прелоада (верхний уровень, `await`) и Playwright `globalSetup`: стенд стоит, собран из нынешних исходников, и соседи по дорожке живы.
   * Нет стенда — поднимает его, и живёт тот, пока живы прогоны. Решает один раз на прогон: правка посреди него сервер не меняет.
   */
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

  let stopping = false

  const health = (): Promise<Health> => checkHealth(root, address.host, healthPath)
  /** Стенд, который сейчас держат или поднимают для прогонов. */
  const heldStand = (): string | undefined =>
    processesOf(root)
      .map(({ argv }) => heldStandOf(argv))
      .find((stand) => stand !== undefined)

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
    const server = spawn('bun', ['run', SERVER_ENTRY], {
      cwd: root,
      env: { ...previewEnv(), ...extraEnv },
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    server.on('exit', (code, signal) => {
      /* `test:down` гасит обоих, и сервер может умереть раньше, чем сигнал дойдёт сюда. */
      stopping ||= signal === 'SIGTERM'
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
    const deadline = Date.now() + timing.startMs
    for (;;) {
      const answer = await health()
      if (answer.state === 'ready') return
      if (answer.state === 'broken' || Date.now() > deadline) throw new Error(answer.problem)
      await delay(200)
    }
  }

  async function raise(): Promise<void> {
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
      await build.run({ ...env, NODE_ENV: 'production' })
    }

    log(`БД ${address.dbName}`)
    await ensureDb(address.dbName)
    /* Без кэша: база живёт с дорожкой, а файл кэша — с чекаутом, и переживший её кэш отдал бы пустую базу. На накатанной БД
       мигратор ничего не делает. */
    const [command, ...args] = options.migrate
    const code = await execute(root, env, command, args)
    if (code !== 0) throw new Error(`${options.migrate.join(' ')} упал с кодом ${code}`)

    if ((await health()).state === 'absent') startPreview((await options.prepare?.(address)) ?? {})
    await waitUntilReady()
  }

  /* Группа процессов у держателя прогонов своя: сборка и мигратор уходят вместе с ним. Причина остаётся в журнале — его конец увидит
     прогон, у которого стенд погас под руками. */
  async function stopHeld(reason: string): Promise<void> {
    stopping = true
    log(`${reason} — гашу стенд`)
    await terminate(root, isPreview)
    process.kill(0, 'SIGKILL')
  }

  /** Ждёт сервер, который поднимает держатель прогонов; `false` — держателя нет, а сервер не готов. */
  async function raisedByHolder(): Promise<boolean> {
    let deadline = Infinity
    for (;;) {
      const isHeld = heldStand() !== undefined
      const answer = await health()
      if (answer.state === 'ready') return true
      if (!isHeld) return false
      /* Сборка и миграции идут, сколько идут; срок — серверу, который уже отвечает. */
      if (answer.state === 'waiting') deadline = Math.min(deadline, Date.now() + timing.startMs)
      if (answer.state === 'broken' || Date.now() > deadline) throw new Error(answer.problem)
      await delay(200)
    }
  }

  /** На стенде идёт прогон. Тому, у которого сервера уже нет, мешать нечему. */
  const isInUse = async (): Promise<boolean> =>
    liveRuns(root).length > 0 && (heldStand() !== undefined || (await health()).state === 'ready')

  /** Под замком: принимает стенд, поднимает его или называет, почему он не годится, пока на нём идёт другой прогон. */
  async function acceptStand(run: string): Promise<string | undefined> {
    const build = testBuild(root, buildInputs)
    const stand = `${options.port}:${build.hash}`
    const held = heldStand()
    const answer = await health()

    /* Держатель собирает эти же исходники или уже собрал. */
    if (held === stand && answer.state !== 'broken') {
      if (answer.state === 'absent') console.error(`• стенд уже поднимают — жду (${STAND_LOG})`)
      if (!(await raisedByHolder())) return acceptStand(run)
      register(root, run, 'held')
      return undefined
    }

    const others = processesOf(root).map(({ argv }) => argv)
    const isManual = others.some((argv) => isTestServer(argv) && heldStandOf(argv) === undefined)
    const isOurs = held !== undefined || others.some(isPreview)
    if (answer.state !== 'absent' && (isManual || !isOurs)) {
      if (answer.state !== 'ready') throw new Error(answer.problem)
      if (build.stale !== undefined) {
        throw new Error(
          'Исходники или .output изменились, а стенд поднят руками. Остановите его — Ctrl+C или bun run test:down, — ' +
            'и прогон поднимет новый сам',
        )
      }
      register(root, run, 'manual')
      return undefined
    }

    if (held === undefined && answer.state === 'absent') {
      console.error(`• стенда нет — поднимаю (${STAND_LOG})`)
    } else {
      const reason =
        held === undefined && answer.state !== 'broken'
          ? 'процесс, державший стенд, погиб'
          : 'исходники или .output изменились'
      if (await isInUse()) return reason
      console.error(`• ${reason} — поднимаю стенд заново (${STAND_LOG})`)
      await terminate(root, (argv) => heldStandOf(argv) !== undefined || isPreview(argv))
    }
    await startHolder(root, run, stand)
    register(root, run, 'held')
    return undefined
  }

  return {
    ...address,
    previewEnv,
    ensureDb,

    async assertReady() {
      const run = currentRun(root)
      while (acceptedStand(root, run) === undefined) {
        const obstacle = await exclusively(root, async () =>
          acceptedStand(root, run) === undefined ? acceptStand(run) : undefined,
        )
        if (obstacle === undefined) break
        const pids = liveRuns(root).map((other) => Number.parseInt(other, 10))
        console.error(`• ${obstacle}, но на стенде идёт другой прогон (pid ${pids.join(', ')}) — жду его конца`)
        /* Не под замком: его ещё попросит воркер того самого прогона, и оба ждали бы друг друга. А стенд за это время мог принять воркер
           нашего: дальше ждать значило бы ждать себя. */
        while (acceptedStand(root, run) === undefined && (await isInUse())) await delay(500)
      }

      const isHeld = acceptedStand(root, run) === 'held'
      if (isHeld) {
        if (!(await raisedByHolder())) throw standFailure(root)
      } else {
        const answer = await health()
        if (answer.state !== 'ready') throw new Error(answer.problem)
      }

      const env = previewEnv()
      const deadline = Date.now() + (isHeld && !hasWaited(root, run) ? timing.neighboursMs : 0)
      for (let isTold = false; ; isTold = true) {
        const checks = await Promise.all(readiness.map((check) => check(env)))
        const problems = checks.filter((problem) => problem !== undefined)
        if (problems.length === 0) return
        if (Date.now() >= deadline) {
          setWaited(root, run)
          throw new Error(problems.join('\n'))
        }
        if (!isTold) console.error(`• стенд стоит, жду соседей: ${problems.join('; ')}`)
        await delay(1_000)
      }
    },

    async serve() {
      if (!existsSync(join(root, '.env.test'))) throw new Error('Нет .env.test: значения для тестов берутся из него')
      if (heldStandOf(process.argv) === undefined) {
        await exclusively(root, async () => {
          await raisedByHolder()
          await raise()
          /* Сервер держат для прогонов: без своей записи этот процесс остался бы без него вслед за последним прогоном. */
          const self = identify(process.pid)
          if (self !== undefined && heldStand() !== undefined) register(root, self, 'manual')
        })
      } else {
        process.on('SIGTERM', () => void stopHeld('получен SIGTERM'))
        void stopAfterRuns(root, () => stopHeld('прогонов не осталось'))
        await raise()
      }
      console.log(`preview ready on :${options.port}`)
      /* Когда сервер уже стоял, держать процесс больше нечем, а вечный `await` верхнего уровня Bun прерывает кодом 13. */
      setInterval(() => {}, 60_000)
    },

    async down() {
      await terminate(
        root,
        (argv, pid) => isTestServer(argv) || isPreview(argv) || isBrowser(argv) || isStandBuild(argv, pid),
      )
      console.log('[test:down] сервер тестов и браузеры сняты')
    },
  }
}
