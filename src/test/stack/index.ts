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
import { isGate, startGate } from './gate.ts'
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

/* Which migrations are applied to the database of the running test stand. Kept in `.output`, like the build
 * mark: in `.tmp` the record could be brought in from another machine. */
const MIGRATED = '.output/.test-stack-migrations'

/** A check before a run: what the tests are missing (a string) or nothing. Gets the preview server's environment. */
export type ReadinessCheck = (env: Record<string, string>) => Promise<string | undefined>

export interface TestStackOptions {
  /** Port of the preview server; each project has its own. */
  port: number
  /** Start of test DB names outside a lane; in a lane `HOSTSTACK_DB_BASE` sets it. */
  dbBase: string
  /** The project's migrator, the same one the rollout Job uses: `['bun', 'scripts/migrate-prod.ts']`.
   * Gets the DB address in `POSTGRES_URL`. */
  migrate: readonly [string, ...string[]]
  /** Readiness probe. Must answer with JSON; from the default endpoint we also expect `status: "ready"`. */
  healthPath?: string
  /** Files and directories the build depends on, beyond the usual ones for Nuxt. */
  buildInputs?: readonly string[]
  /** Keys that need real values from the environment instead of `.env.test`. */
  envWhitelist?: readonly string[]
  /** Variables of the build, migrator and server beyond `.env.test`. */
  env?: (address: StackAddress) => Record<string, string>
  /** After migrations and before the server starts: queues, roles, keys. Variables it returns go to this server launch. */
  prepare?: (address: StackAddress) => Promise<Record<string, string> | void>
  readiness?: readonly ReadinessCheck[]
}

export interface TestStack extends StackAddress {
  /**
   * The environment in which the test stand builds, migrates and runs the server: `.env.test` and the stand's addresses. From the process
   * environment, only system keys and `envWhitelist`: real secrets and the dev server's database have no place in tests.
   */
  previewEnv: () => Record<string, string>
  /** Creates a DB next to the test one if it does not exist, and returns its address. Start the name with `dbBase`. */
  ensureDb: (name: string) => Promise<string>
  /**
   * For the preload (top level, `await`) and Playwright `globalSetup`: the test stand is up, built from the
   * current sources, and its neighbors in the lane are alive. If there is no stand, starts one, and it lives
   * as long as runs are alive. Decides once per run: an edit in the middle of the tests does not change
   * the server.
   */
  assertReady: () => Promise<void>
  /** The same on a server of its own, unless other runs are on the stand: one that has outlived the former run by some seconds remembers it,
   *  a limit used up in its memory, say. */
  assertFresh: () => Promise<void>
  /** `nuxt-stack test:server`: builds, migrates and keeps the server running until it is shut down. */
  serve: () => Promise<void>
  /** `nuxt-stack test:down`: shuts down the test server and the browsers, orphaned ones included. */
  down: () => Promise<void>
}

function log(line: string): void {
  console.log(`[test:server] ${line}`)
}

/* With the last key, the `oven/bun` image and the lane turn off the transpiler cache: without it Bun would write
   megabytes to disk on every server start, which does not happen in production. */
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

/* The lane passes the server the addresses of its neighbors (storage) as a single JSON. */
function laneServerEnv(): Record<string, string> {
  const env: Record<string, string> = JSON.parse(process.env.HOSTSTACK_SERVER_ENV_JSON || '{}')
  return env
}

/** A neighbour in the lane with a health probe. The sleep of the lane stops it, and `lane exec` does not wake them all: without the check tests would fail at random. */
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

/* A service without which the tests have nothing to do on the stand. The driver does not name it in its failure, a silent host
   takes a minute of waiting, and without Redis the server even considers itself ready. */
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

/** A check while there is no server yet: at that point it is allowed both to throw and to not answer. */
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
 * Playwright browsers left after a run: a failed run does not shut them down, and they hold half a gigabyte.
 * For `globalTeardown`. Leaves the browsers of a neighboring run alone while it is alive.
 */
export async function killBrowsers(): Promise<void> {
  const root = process.cwd()
  const own = acceptedRunOf(root, process.pid)
  await terminate(root, (argv, pid) => isBrowser(argv) && [own, undefined].includes(acceptedRunOf(root, pid)))
}

/** Test stand: one preview server of the production build and one DB for all suites. Isolation is by data, not by workers. */
export function defineTestStack(options: TestStackOptions): TestStack {
  const root = process.cwd()
  const port = String(options.port)
  const address = stackAddress(options.port, options.dbBase)
  const { healthPath = READINESS_PATH, envWhitelist = [], buildInputs = [], readiness = [] } = options

  /** This process holds the stand for runs, not for a person. */
  const isHolder = heldPortOf(process.argv) !== undefined
  let stopping = false
  /** Sources the stand was built from while the run was watching; the last are the ones it is waiting for. */
  const seen: string[] = []
  const describedAt = (): number | undefined => statSync(join(root, STACK_FILE), { throwIfNoEntry: false })?.mtimeMs
  const description = describedAt()
  /** The stand description has changed, but this process read the old one: tests would run with it on the new stand. */
  function refuseOutdated(): void {
    if (describedAt() === description) return
    throw new Error(`${STACK_FILE} изменился, а прогон прочёл прежний: запустите его ещё раз`)
  }

  /** The server of this stand: a person could also have started a server of the same build, on another port. */
  const isServer = (argv: readonly string[], pid: number): boolean => isPreview(argv) && environOf(pid).PORT === port

  const health = (): Promise<Health> => checkHealth(root, address.host, healthPath)

  function findIn(look: (argv: readonly string[], pid: number) => string | undefined): string | undefined {
    return processesOf(root)
      .map(({ argv, pid }) => look(argv, pid))
      .find((found) => found !== undefined)
  }
  /** Port of the stand that is being held or brought up for runs. */
  const heldPort = (): string | undefined => findIn(heldPortOf)
  /** Sources the stand is being built from right now. */
  const sourcesInBuild = (): string | undefined => findIn(standBuildOf)
  const dropHeldStand = (): Promise<void> =>
    terminate(root, (argv, pid) => heldPortOf(argv) !== undefined || isServer(argv, pid) || isGate(argv))

  /* `drizzle` is the directory of the package's migrator, unless it was given another; a file from the command is the migrator itself. */
  const migrationsHash = (): string => hashInputs(root, ['drizzle', ...options.migrate])
  const isMigrated = (): boolean =>
    existsSync(join(root, MIGRATED)) && readFileSync(join(root, MIGRATED), 'utf8') === migrationsHash()

  /** The port is taken by something other than the stand: there is nowhere to bring it up, and `test:down` will not help. */
  function refuseStranger(): void {
    if (processesOf(root).some(({ argv, pid }) => isServer(argv, pid))) return
    const pid = listenerOf(options.port)
    const command = pid === undefined ? '' : argvOf(pid).join(' ').trim()
    /* The command line is already gone while the port is still taken: a process that is exiting, including the previous stand server. */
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
      /* `test:down` stops both, and the server may die before the signal gets here. The log has to name the reason all the same. */
      if (!stopping && signal === 'SIGTERM') {
        stopping = true
        log('получен SIGTERM — гашу стенд')
      }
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
    /* A live server of the previous build would keep serving its HTML, while its chunks would be gone from disk. */
    if ((await health()).state !== 'absent') {
      throw new Error(`${build.stale}, а порт ${port} занят прежним сервером: сначала bun run test:down`)
    }
    log(`собираю: ${build.stale}`)
    /* Same as in the rollout. With `test`, Nuxt would build something else: the same `buildId` for all builds, without
       import protection and without route rules in the browser. */
    const { code, changed } = await build.run({ ...previewEnv(), NODE_ENV: 'production' })
    if (changed.length > 0) {
      const rest = changed.length > 5 ? ` и ещё ${changed.length - 5}` : ''
      log(`во время сборки изменились: ${changed.slice(0, 5).join(', ')}${rest}`)
      if (isHolder) process.exit(SOURCES_CHANGED)
    }
    if (code !== 0) throw new Error(`nuxt build упал с кодом ${code}`)
  }

  async function ensureServer(): Promise<void> {
    /* A run may be in progress on a running server, and applying migrations again would disrupt it. */
    if ((await health()).state === 'ready' && isMigrated()) return
    log(`БД ${address.dbName}`)
    await ensureDb(address.dbName)
    /* No cache: the database lasts as long as the lane and the cache file as long as the checkout, and a cache that
       outlived the database would return an empty database. On a migrated DB the migrator does nothing. */
    const migrations = migrationsHash()
    const [command, ...args] = options.migrate
    const code = await execute(root, previewEnv(), command, args)
    if (code !== 0) throw new Error(`${options.migrate.join(' ')} упал с кодом ${code}`)
    writeFileSync(join(root, MIGRATED), migrations)

    if ((await health()).state === 'absent') {
      const prepared = (await options.prepare?.(address)) ?? {}
      startPreview({ ...(await startGate(root, { ...previewEnv(), ...prepared })), ...prepared })
    }
    await waitUntilReady()
  }

  /* The run holder has its own process group: the build and the migrator go down with it. The reason stays in the
     log: the end of the log will be seen by the run whose test stand was shut down from under it. */
  async function stopHeld(reason: string): Promise<void> {
    stopping = true
    log(`${reason} — гашу стенд`)
    await terminate(root, isServer)
    process.kill(0, 'SIGKILL')
  }

  /** Waits for the server that the run holder is bringing up; `false`: there is no holder and the server is not ready. */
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
      /* The build and migrations take as long as they take; the deadline is for a server that already responds. */
      if (answer.state === 'waiting') deadline = Math.min(deadline, Date.now() + timing.startMs)
      if (answer.state === 'broken' || Date.now() > deadline) throw new Error(answer.problem)
      await delay(200)
    }
  }

  /** Postgres and Redis of the test stand. Outside a lane the Redis address is a fallback: the project may have none at all. */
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

  /** Waits until all of them respond, no longer than `limitMs`, and if that fails, names the missing ones. */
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

  /** A run is in progress on the test stand. A run whose server is already gone has nothing left to disrupt. */
  const isInUse = async (): Promise<boolean> =>
    liveRuns(root).length > 0 && (heldPort() !== undefined || (await health()).state === 'ready')

  /** Under the lock: accepts the test stand, brings it up, or says why it is unfit while another run is on it. */
  async function acceptStand(run: string): Promise<string | undefined> {
    refuseStranger()
    refuseOutdated()
    /* Before our own fingerprint: if what is being built is not what is there now, the sources changed after that build started. */
    const inBuild = sourcesInBuild()
    const build = testBuild(root, buildInputs)
    const held = heldPort()
    const answer = await health()

    if (held === port && (answer.state === 'absent' || answer.state === 'waiting')) {
      const isCurrent = inBuild === undefined ? build.stale === undefined : inBuild === build.hash
      /* No point finishing a stand of old sources nobody waits for. If someone does, the holder itself will build from the current ones. */
      if (isCurrent || (answer.state === 'absent' && liveRuns(root).length > 0)) {
        if (answer.state === 'absent') console.error(`• стенд уже поднимают — жду (${STAND_LOG})`)
        if (isCurrent) seen.push(build.hash)
        else if (inBuild !== undefined) await terminate(root, (argv, pid) => standBuildOf(argv, pid) === inBuild)
        if ((await raisedByHolder()) || seen.at(-1) !== testBuild(root, buildInputs).hash) return acceptStand(run)
        /* The test stand failed to come up from these same sources and will not come up a second time: the run will get the same error. */
        register(root, run, 'held')
        return undefined
      }
    }

    /* Why the running test stand is no longer the right one. */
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
    /* Before the build: without the database its minutes would be wasted. */
    await untilReady(run, services(), timing.servicesMs)
    console.error(`• ${action} (${STAND_LOG})`)
    /* On a free port too: the server of a dead holder might not have started listening yet. */
    await dropHeldStand()
    seen.push(build.hash)
    /* Before the holder: without runs it does not start a build. */
    register(root, run, 'held')
    await startHolder(root, run, port)
    /* The build takes minutes, but which neighbors are missing is visible already. */
    const missing = await problemsOf(readiness.map(early))
    if (missing.length > 0) console.error(`• пока не готовы: ${missing.join('; ')}`)
    return undefined
  }

  /** Under the lock. The runs are over, but their stand is still up: in a few seconds it would shut down by itself. */
  async function dropLeftStand(): Promise<void> {
    if (heldPort() !== undefined && liveRuns(root).length === 0) await dropHeldStand()
  }

  return {
    ...address,
    previewEnv,
    ensureDb,

    async assertFresh() {
      await exclusively(root, dropLeftStand)
      await this.assertReady()
    },

    async assertReady() {
      const run = currentRun(root)
      while (acceptedStand(root, run) === undefined) {
        const obstacle = await exclusively(root, async () =>
          acceptedStand(root, run) === undefined ? acceptStand(run) : undefined,
        )
        if (obstacle === undefined) break
        const pids = liveRuns(root).map((other) => Number.parseInt(other, 10))
        console.error(`• ${obstacle}, но на стенде идёт другой прогон (pid ${pids.join(', ')}) — жду его конца`)
        /* Not under the lock: the worker of that very run will still request the lock, and both would wait for each other.
           And a worker of our run may have accepted the stand in the meantime: waiting further would mean waiting for ourselves. */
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
        /* The holder finishes a build it has started even without runs: an abandoned one would be of no use to anyone,
           and the next one will use a finished one. But without runs it will not start a new one. */
        if (liveRuns(root).length === 0) await stopHeld('прогонов не осталось')
        await ensureBuild()
        void stopAfterRuns(root, () => stopHeld('прогонов не осталось'))
        await ensureServer()
      } else {
        await exclusively(root, async () => {
          refuseStranger()
          await raisedByHolder()
          await dropLeftStand()
          await ensureBuild()
          await ensureServer()
          /* The server is kept for runs: without its own record this process would lose it right after the last run. */
          const self = identify(process.pid)
          if (self !== undefined && heldPort() !== undefined) register(root, self, 'manual')
        })
      }
      console.log(`preview ready on :${options.port}`)
      /* If the server was already up, nothing else keeps the process alive, and Bun aborts an endless top-level `await` with code 13. */
      setInterval(() => {}, 60_000)
    },

    async down() {
      await terminate(
        root,
        (argv, pid) =>
          isTestServer(argv) ||
          isPreview(argv) ||
          isBrowser(argv) ||
          isGate(argv) ||
          standBuildOf(argv, pid) !== undefined,
      )
      console.log('[test:down] сервер тестов и браузеры сняты')
    },
  }
}
