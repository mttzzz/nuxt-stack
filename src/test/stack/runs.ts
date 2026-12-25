import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { argvOf, environOf, identify, parentOf } from './processes.ts'

/* Runs and the stand they bring up themselves. A separate process keeps it (`nuxt-stack test:server` with a
   marker), and it lives as long as at least one run that has accepted this stand is alive. */

export const STAND_LOG = '.tmp/test-stack/server.log'
const RUNS = '.tmp/test-stack/runs'
const CLI = fileURLToPath(new URL('../../cli/index.ts', import.meta.url))
const HELD = '--held='
const LOG_TAIL_LINES = 40

/** Description of the stand that the runs bring up. */
export const STACK_FILE = 'test/stack.ts'
/** The holder exits with this code when the sources changed while it was building: it is started again. */
export const SOURCES_CHANGED = 75

/** Changed only by the package's tests: this module is not accessible to a project. */
export const timing = {
  /** How long the server is given to start. */
  startMs: 90_000,
  /** How long a run waits for Postgres and Redis: after the lane sleeps, they take seconds to come up. */
  servicesMs: 15_000,
  /** How long to wait for a single reply from a service. */
  answerMs: 3_000,
  /** How long the stand waits for the next run: `bun test a && bun test b` gets by with one stand. */
  lingerMs: 12_000,
  /** How long a run waits for neighbors: some of the lane's services are ready only after the stand is up. */
  neighboursMs: 180_000,
}

/** `held`: the stand lives while runs are alive; `manual`: started by hand, and stopped by hand. */
type StandKind = 'held' | 'manual'

/** Marker of the run holder: the port of its stand. A stand started by hand has none. */
export const heldPortOf = (argv: readonly string[]): string | undefined =>
  argv.find((arg) => arg.startsWith(HELD))?.slice(HELD.length)

async function tryLock(path: string): Promise<Server | undefined> {
  const server = createServer().listen({ path })
  try {
    await once(server, 'listening')
    return server
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') return undefined
    throw error
  }
}

/**
 * Only the lock owner may accept the stand, bring it up and shut it down: otherwise a run could accept a server
 * that is already being shut down. The lock is a socket in the abstract namespace: the kernel removes it
 * together with the process, so a lock never has to be taken away from a dead one.
 */
export async function exclusively<T>(root: string, work: () => Promise<T>): Promise<T> {
  const path = `\0nuxt-stack:${createHash('sha256').update(root).digest('hex')}`
  let lock = await tryLock(path)
  for (let attempt = 1; lock === undefined; attempt += 1) {
    if (attempt === 20) console.error('• стенд занят другим процессом — жду')
    await delay(100)
    lock = await tryLock(path)
  }
  try {
    return await work()
  } finally {
    lock.close()
  }
}

/* What a run has already decided about itself is on disk, not in memory: the preload is executed anew in every file and in every worker. */
const isNoted = (root: string, run: string, what: string): boolean => existsSync(join(root, RUNS, `${run}.${what}`))

function note(root: string, run: string, what: string): void {
  mkdirSync(join(root, RUNS), { recursive: true })
  writeFileSync(join(root, RUNS, `${run}.${what}`), '')
}

/** Which stand the run has already accepted. */
export const acceptedStand = (root: string, run: string): StandKind | undefined =>
  (['held', 'manual'] as const).find((kind) => isNoted(root, run, kind))

/** Live runs that have accepted the stand; removes the records of dead ones. */
export function liveRuns(root: string): string[] {
  const dir = join(root, RUNS)
  if (!existsSync(dir)) return []
  const runs = new Set<string>()
  for (const name of readdirSync(dir)) {
    const run = name.slice(0, name.indexOf('.'))
    if (identify(Number.parseInt(run, 10)) !== run) rmSync(join(dir, name), { force: true })
    else if (acceptedStand(root, run) !== undefined) runs.add(run)
  }
  return [...runs]
}

export function register(root: string, run: string, kind: StandKind): void {
  /* With a stand started by hand, nothing else removes the records of dead runs. */
  liveRuns(root)
  note(root, run, kind)
}

/** A run waits for services and neighbors only once: if it gave up, each following file would wait for them again. */
export const hasWaited = (root: string, run: string): boolean => isNoted(root, run, 'waited')
export const setWaited = (root: string, run: string): void => note(root, run, 'waited')

/** A run that has already accepted the stand: the process itself or one of its ancestors. */
export function acceptedRunOf(root: string, pid: number): string | undefined {
  for (let ancestor = pid; ancestor > 0; ancestor = parentOf(ancestor)) {
    const run = identify(ancestor)
    if (run !== undefined && acceptedStand(root, run) !== undefined) return run
  }
  return undefined
}

/**
 * The run this process belongs to is the runner's main process. First we look among the ancestors for one that
 * has already accepted the stand: a program started by a test is part of the run, and as a new run it would
 * wait for the end of the one that is waiting for it.
 */
export function currentRun(root: string): string {
  const accepted = acceptedRunOf(root, process.pid)
  if (accepted !== undefined) return accepted
  /* Bun replaces `process.argv` in the preload; Playwright sets `TEST_WORKER_INDEX` for its workers. */
  const isWorker = argvOf(process.pid).includes('--test-worker') || process.env.TEST_WORKER_INDEX !== undefined
  const run = identify(isWorker ? process.ppid : process.pid)
  if (run === undefined) throw new Error('Прогон уже закончился')
  return run
}

/**
 * Starts the test stand holder. Goes through `sh`, which exits immediately: `bun test` kills its children
 * after every file, even detached ones. The same `sh` appends the exit code to the log, whatever the holder
 * died of. It also starts over if the sources changed in the middle of the build: with a new process, because
 * the old one has already read the stand description with all its imports.
 */
export async function startHolder(root: string, run: string, port: string): Promise<void> {
  const log = join(root, STAND_LOG)
  mkdirSync(dirname(log), { recursive: true })
  rmSync(log, { force: true })
  const output = openSync(log, 'a')
  const script = `(for build in 1 2 3; do "$@"; code=$?; [ $code = ${SOURCES_CHANGED} ] || break; done; echo "[test:server] код выхода $code") &`
  const holder = ['bun', CLI, 'test:server', STACK_FILE, `${HELD}${port}`]
  const shell = spawn('sh', ['-c', script, 'sh', ...holder], {
    cwd: root,
    /* The environment the run was started with: the preload manages to overwrite its own with the values from
       `.env.test`, while the stand needs the real addresses and keys, the same as a manually started one has.
       Without the `lane exec` mark: the lane kills an aborted launch as a whole by it, and a neighboring run
       may also be using the stand. */
    env: { ...environOf(Number.parseInt(run, 10)), LANE_EXEC_ID: undefined },
    detached: true,
    stdio: ['ignore', output, output],
  })
  closeSync(output)
  await once(shell, 'exit')
}

/** The log tail goes to the run's first failure: the preload runs in every file, and in a hundred copies the summary would drown. */
export function standFailure(root: string, run: string): Error {
  if (isNoted(root, run, 'told')) {
    /* No stack: with it Bun also prints a piece of the source. */
    const { stackTraceLimit } = Error
    Error.stackTraceLimit = 0
    const error = new Error(`Стенд не поднялся или погас: причина — в первой ошибке прогона и в ${STAND_LOG}`)
    Error.stackTraceLimit = stackTraceLimit
    return error
  }
  note(root, run, 'told')
  const log = join(root, STAND_LOG)
  const lines = existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : []
  return new Error(`Стенд не поднялся или погас. Конец ${STAND_LOG}:\n${lines.slice(-LOG_TAIL_LINES).join('\n')}`)
}

/** Shuts down the stand when no runs are left. The last check is under the lock: a run may have taken the stand at the last moment. */
export async function stopAfterRuns(root: string, stop: () => Promise<void>): Promise<void> {
  let lastSeen = Date.now()
  for (;;) {
    if (liveRuns(root).length > 0) lastSeen = Date.now()
    if (Date.now() - lastSeen >= timing.lingerMs) {
      await exclusively(root, async () => {
        if (liveRuns(root).length === 0) await stop()
      })
    }
    await delay(250)
  }
}
