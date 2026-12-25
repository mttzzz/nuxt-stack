import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { readEnvTest } from '../env.ts'
import { stackAddress, type StackAddress } from './address.ts'
import { hashInputs, SERVER_ENTRY, testBuild } from './build.ts'
import { ensureDatabase } from './database.ts'
import { checkHealth, type Health, READINESS_PATH } from './health.ts'
import {
  argvOf,
  environOf,
  execute,
  identify,
  isBrowser,
  isPreview,
  isTestServer,
  listenerOf,
  processesOf,
  standBuildOf,
  terminate,
} from './processes.ts'
import {
  acceptedRunOf,
  acceptedStand,
  currentRun,
  exclusively,
  hasWaited,
  heldPortOf,
  liveRuns,
  register,
  setWaited,
  SOURCES_CHANGED,
  STACK_FILE,
  STAND_LOG,
  standFailure,
  startHolder,
  stopAfterRuns,
  timing,
} from './runs.ts'

export type { StackAddress } from './address.ts'

/* Какие миграции накатаны на базу стоящего стенда. В `.output`, как и отметка сборки: в `.tmp` запись могли бы принести с другой машины. */
const MIGRATED = '.output/.test-stack-migrations'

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
   * Нет стенда — поднимает его, и живёт тот, пока живы прогоны. Решает один раз на прогон: правка посреди тестов сервер не меняет.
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

/* Последним ключом образ `oven/bun` и дорожка выключают кэш транспилятора: без него Bun на каждом старте сервера писал бы на диск мегабайты,
   чего в проде нет. */
const SYSTEM_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TERM',
  'TZ',
  'BUN_RUNTIME_TRANSPILER_CACHE_PATH',
]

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

/* Служба, без которой тестам на стенде делать нечего. Драйвер в своём отказе её не называет, молчащий хост ждёт минуту, а без Redis сервер
   и вовсе считает себя готовым. */
function tcpService(name: string, host: string, port: number): ReadinessCheck {
  return async () => {
    const socket = connect({ host, port })
    try {
      await once(socket, 'connect', { signal: AbortSignal.timeout(timing.answerMs) })
      return undefined
    } catch {
      return `${name} не отвечает на ${host}:${port}`
    } finally {
      socket.destroy()
    }
  }
}

/** Проверка, пока сервера ещё нет: тогда она вправе и упасть, и не ответить. */
function early(check: ReadinessCheck): ReadinessCheck {
  return async (env) => {
    try {
      return await Promise.race([check(env), delay(timing.answerMs, undefined)])
    } catch {
      return undefined
    }
  }
}

/**
 * Браузеры Playwright, оставшиеся после прогона: упавший прогон их не гасит, а держат они полгигабайта. Для `globalTeardown`. Браузеров
 * соседнего прогона, пока он жив, не трогает.
 */
export async function killBrowsers(): Promise<void> {
  const root = process.cwd()
  const own = acceptedRunOf(root, process.pid)
  await terminate(root, (argv, pid) => isBrowser(argv) && [own, undefined].includes(acceptedRunOf(root, pid)))
}

/** Стенд тестов: один preview-сервер прод-сборки и одна БД на все наборы. Изоляция — по данным, а не по воркерам. */
export function defineTestStack(options: TestStackOptions): TestStack {
  const root = process.cwd()
  const port = String(options.port)
  const address = stackAddress(options.port, options.dbBase)
  const { healthPath = READINESS_PATH, envWhitelist = [], buildInputs = [], readiness = [] } = options

  /** Этот процесс держит стенд для прогонов, а не для человека. */
  const isHolder = heldPortOf(process.argv) !== undefined
  let stopping = false
  /** Исходники, из которых стенд собирали на глазах у прогона; последние — те, которых он ждёт. */
  const seen: string[] = []
  const describedAt = (): number | undefined => statSync(join(root, STACK_FILE), { throwIfNoEntry: false })?.mtimeMs
  const description = describedAt()
  /** Описание стенда изменилось, а этот процесс прочёл прежнее: на новом стенде тесты пошли бы с ним. */
  function refuseOutdated(): void {
    if (describedAt() === description) return
    throw new Error(`${STACK_FILE} изменился, а прогон прочёл прежний: запустите его ещё раз`)
  }

  /** Сервер этого стенда: сервер той же сборки человек мог запустить и сам, на другом порту. */
  const isServer = (argv: readonly string[], pid: number): boolean => isPreview(argv) && environOf(pid).PORT === port

  const health = (): Promise<Health> => checkHealth(root, address.host, healthPath)

  function findIn(look: (argv: readonly string[], pid: number) => string | undefined): string | undefined {
    return processesOf(root)
      .map(({ argv, pid }) => look(argv, pid))
      .find((found) => found !== undefined)
  }
  /** Порт стенда, который держат или поднимают для прогонов. */
  const heldPort = (): string | undefined => findIn(heldPortOf)
  /** Исходники, из которых стенд собирают прямо сейчас. */
  const sourcesInBuild = (): string | undefined => findIn(standBuildOf)
  const dropHeldStand = (): Promise<void> =>
    terminate(root, (argv, pid) => heldPortOf(argv) !== undefined || isServer(argv, pid))

  /* `drizzle` — каталог мигратора пакета, пока ему не назвали другой; файл из команды — сам мигратор. */
  const migrationsHash = (): string => hashInputs(root, ['drizzle', ...options.migrate])
  const isMigrated = (): boolean =>
    existsSync(join(root, MIGRATED)) && readFileSync(join(root, MIGRATED), 'utf8') === migrationsHash()

  /** Порт занят не стендом: поднять его негде, и `test:down` не поможет. */
  function refuseStranger(): void {
    if (processesOf(root).some(({ argv, pid }) => isServer(argv, pid))) return
    const pid = listenerOf(options.port)
    const command = pid === undefined ? '' : argvOf(pid).join(' ').trim()
    /* Командной строки уже нет, а порт ещё занят — у процесса, который завершается, в том числе у прежнего сервера стенда. */
    if (command === '') return
    throw new Error(
      `Порт ${port} занят чужим процессом: pid ${pid}, ${command}. Остановите его или дайте стенду другой порт`,
    )
  }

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

  async function ensureBuild(): Promise<void> {
    const build = testBuild(root, buildInputs)
    if (build.stale === undefined) {
      log('сборка актуальна')
      return
    }
    /* Живой сервер прошлой сборки продолжил бы отдавать свой HTML, а его чанки с диска ушли бы. */
    if ((await health()).state !== 'absent') {
      throw new Error(`${build.stale}, а порт ${port} занят прежним сервером: сначала bun run test:down`)
    }
    log(`собираю: ${build.stale}`)
    /* Как у выкатки. С `test` Nuxt собрал бы другое: один и тот же `buildId` у всех сборок, без защиты импортов и без правил
       маршрутов в браузере. */
    const { code, changed } = await build.run({ ...previewEnv(), NODE_ENV: 'production' })
    if (changed.length > 0) {
      const rest = changed.length > 5 ? ` и ещё ${changed.length - 5}` : ''
      log(`во время сборки изменились: ${changed.slice(0, 5).join(', ')}${rest}`)
      if (isHolder) process.exit(SOURCES_CHANGED)
    }
    if (code !== 0) throw new Error(`nuxt build упал с кодом ${code}`)
  }

  async function ensureServer(): Promise<void> {
    /* На стоящем сервере может идти прогон, и повторный накат ему помешал бы. */
    if ((await health()).state === 'ready' && isMigrated()) return
    log(`БД ${address.dbName}`)
    await ensureDb(address.dbName)
    /* Без кэша: база живёт с дорожкой, а файл кэша — с чекаутом, и переживший её кэш отдал бы пустую базу. На накатанной БД
       мигратор ничего не делает. */
    const migrations = migrationsHash()
    const [command, ...args] = options.migrate
    const code = await execute(root, previewEnv(), command, args)
    if (code !== 0) throw new Error(`${options.migrate.join(' ')} упал с кодом ${code}`)
    writeFileSync(join(root, MIGRATED), migrations)

    if ((await health()).state === 'absent') startPreview((await options.prepare?.(address)) ?? {})
    await waitUntilReady()
  }

  /* Группа процессов у держателя прогонов своя: сборка и мигратор уходят вместе с ним. Причина остаётся в журнале — его конец увидит
     прогон, у которого стенд погас под руками. */
  async function stopHeld(reason: string): Promise<void> {
    stopping = true
    log(`${reason} — гашу стенд`)
    await terminate(root, isServer)
    process.kill(0, 'SIGKILL')
  }

  /** Ждёт сервер, который поднимает держатель прогонов; `false` — держателя нет, а сервер не готов. */
  async function raisedByHolder(): Promise<boolean> {
    let deadline = Infinity
    for (;;) {
      const answer = await health()
      if (answer.state === 'ready') return true
      const sources = sourcesInBuild()
      if (sources !== undefined && sources !== seen.at(-1)) {
        refuseOutdated()
        if (seen.length > 0) {
          console.error(`• исходники изменились — стенд собирают заново, тесты пойдут на нынешних (${STAND_LOG})`)
        }
        seen.push(sources)
      }
      if (heldPort() !== port) return false
      /* Сборка и миграции идут, сколько идут; срок — серверу, который уже отвечает. */
      if (answer.state === 'waiting') deadline = Math.min(deadline, Date.now() + timing.startMs)
      if (answer.state === 'broken' || Date.now() > deadline) throw new Error(answer.problem)
      await delay(200)
    }
  }

  /** Postgres и Redis стенда. Вне дорожки адрес Redis запасной: у проекта его может не быть вовсе. */
  function services(): ReadinessCheck[] {
    const url = new URL(address.postgresUrl)
    const postgres = tcpService('Postgres', url.hostname, Number(url.port))
    if (!process.env.HOSTSTACK_REDIS_HOST) return [postgres]
    return [postgres, tcpService('Redis', address.redis.host, address.redis.port)]
  }

  async function problemsOf(checks: readonly ReadinessCheck[]): Promise<string[]> {
    const env = previewEnv()
    const answers = await Promise.all(checks.map((check) => check(env)))
    return answers.filter((problem) => problem !== undefined)
  }

  /** Ждёт, пока ответят все, не дольше `limitMs`, а не дождался — называет, кого нет. */
  async function untilReady(run: string, checks: readonly ReadinessCheck[], limitMs: number): Promise<void> {
    const deadline = Date.now() + (hasWaited(root, run) ? 0 : limitMs)
    for (let isTold = false; ; isTold = true) {
      const problems = await problemsOf(checks)
      if (problems.length === 0) return
      if (Date.now() >= deadline) {
        setWaited(root, run)
        throw new Error(problems.join('\n'))
      }
      if (!isTold) console.error(`• жду: ${problems.join('; ')}`)
      await delay(1_000)
    }
  }

  /** На стенде идёт прогон. Тому, у которого сервера уже нет, мешать нечему. */
  const isInUse = async (): Promise<boolean> =>
    liveRuns(root).length > 0 && (heldPort() !== undefined || (await health()).state === 'ready')

  /** Под замком: принимает стенд, поднимает его или называет, почему он не годится, пока на нём идёт другой прогон. */
  async function acceptStand(run: string): Promise<string | undefined> {
    refuseStranger()
    refuseOutdated()
    /* Раньше своего отпечатка: собирают не то, что лежит сейчас, — значит, исходники изменились после начала той сборки. */
    const inBuild = sourcesInBuild()
    const build = testBuild(root, buildInputs)
    const held = heldPort()
    const answer = await health()

    if (held === port && (answer.state === 'absent' || answer.state === 'waiting')) {
      const isCurrent = inBuild === undefined ? build.stale === undefined : inBuild === build.hash
      /* Стенд прежних исходников, которого никто не ждёт, доделывать незачем. А если ждут, держатель сам соберёт из нынешних. */
      if (isCurrent || (answer.state === 'absent' && liveRuns(root).length > 0)) {
        if (answer.state === 'absent') console.error(`• стенд уже поднимают — жду (${STAND_LOG})`)
        if (isCurrent) seen.push(build.hash)
        else if (inBuild !== undefined) await terminate(root, (argv, pid) => standBuildOf(argv, pid) === inBuild)
        if ((await raisedByHolder()) || seen.at(-1) !== testBuild(root, buildInputs).hash) return acceptStand(run)
        /* Из этих же исходников стенд не поднялся и во второй раз не поднимется: у прогона будет та же ошибка. */
        register(root, run, 'held')
        return undefined
      }
    }

    /* Почему стоящий стенд уже не тот. */
    const change = build.stale ?? (isMigrated() ? undefined : 'миграции изменились')
    if (held === port && answer.state === 'ready' && change === undefined) {
      register(root, run, 'held')
      return undefined
    }

    const others = processesOf(root)
    const isManual = others.some(({ argv }) => isTestServer(argv) && heldPortOf(argv) === undefined)
    const isOurs = held !== undefined || others.some(({ argv, pid }) => isServer(argv, pid))
    if (answer.state !== 'absent' && (isManual || !isOurs)) {
      if (answer.state !== 'ready') throw new Error(answer.problem)
      if (change !== undefined) {
        throw new Error(
          `Стенд поднят руками, а ${change}. Остановите его — Ctrl+C или bun run test:down, — и прогон поднимет новый сам`,
        )
      }
      register(root, run, 'manual')
      return undefined
    }

    let action = 'стенда нет — поднимаю'
    if (held !== undefined || answer.state !== 'absent') {
      const reason =
        held === undefined && answer.state !== 'broken'
          ? 'процесс, державший стенд, погиб'
          : (change ?? 'исходники или .output изменились')
      if (await isInUse()) return reason
      action = `${reason} — поднимаю стенд заново`
    }
    /* До сборки: без базы её минуты пропали бы. */
    await untilReady(run, services(), timing.servicesMs)
    console.error(`• ${action} (${STAND_LOG})`)
    /* И на свободном порту: сервер погибшего держателя мог ещё не начать слушать. */
    await dropHeldStand()
    seen.push(build.hash)
    /* Раньше держателя: без прогонов он сборку не начинает. */
    register(root, run, 'held')
    await startHolder(root, run, port)
    /* Сборка идёт минуты, а кого из соседей нет, видно уже сейчас. */
    const missing = await problemsOf(readiness.map(early))
    if (missing.length > 0) console.error(`• пока не готовы: ${missing.join('; ')}`)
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
        if (!(await raisedByHolder())) throw standFailure(root, run)
      } else {
        const answer = await health()
        if (answer.state !== 'ready') throw new Error(answer.problem)
      }
      await untilReady(run, readiness, isHeld ? timing.neighboursMs : 0)
    },

    async serve() {
      if (!existsSync(join(root, '.env.test'))) throw new Error('Нет .env.test: значения для тестов берутся из него')
      if (isHolder) {
        process.on('SIGTERM', () => void stopHeld('получен SIGTERM'))
        /* Начатую сборку держатель доделает и без прогонов: брошенная не пригодилась бы никому, а готовую возьмёт следующий. Но новой без
           них не начнёт. */
        if (liveRuns(root).length === 0) await stopHeld('прогонов не осталось')
        await ensureBuild()
        void stopAfterRuns(root, () => stopHeld('прогонов не осталось'))
        await ensureServer()
      } else {
        await exclusively(root, async () => {
          refuseStranger()
          await raisedByHolder()
          /* Прогоны кончились, а их стенд ещё стоит: через секунды он погас бы сам. */
          if (heldPort() !== undefined && liveRuns(root).length === 0) await dropHeldStand()
          await ensureBuild()
          await ensureServer()
          /* Сервер держат для прогонов: без своей записи этот процесс остался бы без него вслед за последним прогоном. */
          const self = identify(process.pid)
          if (self !== undefined && heldPort() !== undefined) register(root, self, 'manual')
        })
      }
      console.log(`preview ready on :${options.port}`)
      /* Когда сервер уже стоял, держать процесс больше нечем, а вечный `await` верхнего уровня Bun прерывает кодом 13. */
      setInterval(() => {}, 60_000)
    },

    async down() {
      await terminate(
        root,
        (argv, pid) =>
          isTestServer(argv) || isPreview(argv) || isBrowser(argv) || standBuildOf(argv, pid) !== undefined,
      )
      console.log('[test:down] сервер тестов и браузеры сняты')
    },
  }
}
