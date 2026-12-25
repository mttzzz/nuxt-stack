import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { argvOf, environOf, identify, parentOf } from './processes.ts'

/* Прогоны и стенд, который они поднимают сами. Держит его отдельный процесс — `nuxt-stack test:server` с пометкой, — и живёт он, пока жив
   хоть один прогон, принявший этот стенд. */

export const STAND_LOG = '.tmp/test-stack/server.log'
const RUNS = '.tmp/test-stack/runs'
const CLI = fileURLToPath(new URL('../../cli/index.ts', import.meta.url))
const HELD = '--held='
const LOG_TAIL_LINES = 40

/** Описание стенда, который поднимают прогоны. */
export const STACK_FILE = 'test/stack.ts'
/** С этим кодом держатель выходит, когда исходники изменились, пока он собирал: его запускают заново. */
export const SOURCES_CHANGED = 75

/** Меняют только тесты пакета: проекту этот модуль недоступен. */
export const timing = {
  /** Сколько серверу даётся на старт. */
  startMs: 90_000,
  /** Сколько прогон ждёт Postgres и Redis: после сна дорожки они поднимаются секунды. */
  servicesMs: 15_000,
  /** Сколько ждать одного ответа службы. */
  answerMs: 3_000,
  /** Сколько стенд ждёт следующего прогона: `bun test a && bun test b` обходится одним. */
  lingerMs: 12_000,
  /** Сколько прогон ждёт соседей: часть служб дорожки готова только после подъёма стенда. */
  neighboursMs: 180_000,
}

/** `held` — стенд живёт, пока живы прогоны; `manual` — поднят руками, и гасят его руками. */
type StandKind = 'held' | 'manual'

/** Пометка держателя прогонов: порт его стенда. У поднятого руками её нет. */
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
 * Принять стенд, поднять его и погасить может только владелец замка: иначе прогон принял бы сервер, который уже гасят. Замок — сокет в
 * абстрактном пространстве имён: ядро убирает его вместе с процессом, и отнимать замок у мёртвого не приходится.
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

/* Что прогон о себе уже решил — на диске, а не в памяти: прелоад исполняется заново в каждом файле и в каждом воркере. */
const isNoted = (root: string, run: string, what: string): boolean => existsSync(join(root, RUNS, `${run}.${what}`))

function note(root: string, run: string, what: string): void {
  mkdirSync(join(root, RUNS), { recursive: true })
  writeFileSync(join(root, RUNS, `${run}.${what}`), '')
}

/** Какой стенд прогон уже принял. */
export const acceptedStand = (root: string, run: string): StandKind | undefined =>
  (['held', 'manual'] as const).find((kind) => isNoted(root, run, kind))

/** Живые прогоны, принявшие стенд; записи умерших убирает. */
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
  /* Со стендом, поднятым руками, записи умерших больше убирать некому. */
  liveRuns(root)
  note(root, run, kind)
}

/** Служб и соседей прогон ждёт один раз: не дождался — каждый следующий файл ждал бы их заново. */
export const hasWaited = (root: string, run: string): boolean => isNoted(root, run, 'waited')
export const setWaited = (root: string, run: string): void => note(root, run, 'waited')

/** Прогон, который уже принял стенд: сам процесс или кто-то из его предков. */
export function acceptedRunOf(root: string, pid: number): string | undefined {
  for (let ancestor = pid; ancestor > 0; ancestor = parentOf(ancestor)) {
    const run = identify(ancestor)
    if (run !== undefined && acceptedStand(root, run) !== undefined) return run
  }
  return undefined
}

/**
 * Прогон, к которому относится этот процесс, — главный процесс раннера. Сначала ищем среди предков уже принявшего стенд: программа, которую
 * запустил тест, — часть прогона, и как новый прогон она ждала бы конца того, кто ждёт её.
 */
export function currentRun(root: string): string {
  const accepted = acceptedRunOf(root, process.pid)
  if (accepted !== undefined) return accepted
  /* `process.argv` в прелоаде Bun подменяет; `TEST_WORKER_INDEX` ставит своим воркерам Playwright. */
  const isWorker = argvOf(process.pid).includes('--test-worker') || process.env.TEST_WORKER_INDEX !== undefined
  const run = identify(isWorker ? process.ppid : process.pid)
  if (run === undefined) throw new Error('Прогон уже закончился')
  return run
}

/**
 * Запускает держателя стенда. Через `sh`, который сразу выходит: своих детей `bun test` гасит после каждого файла, даже отвязанных. Код
 * выхода дописывает в журнал он же — от чего бы держатель ни умер. И он же начинает заново, если исходники изменились посреди сборки: новым
 * процессом, потому что описание стенда со всеми импортами прежний уже прочёл.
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
    /* То, с которым запустили прогон: своё прелоад успевает переписать значениями из `.env.test`, а стенду нужны настоящие адреса и
       ключи — те же, что у поднятого руками. Без метки `lane exec`: оборванный запуск дорожка гасит по ней целиком, а на стенде может
       идти и соседний прогон. */
    env: { ...environOf(Number.parseInt(run, 10)), LANE_EXEC_ID: undefined },
    detached: true,
    stdio: ['ignore', output, output],
  })
  closeSync(output)
  await once(shell, 'exit')
}

/** Конец журнала достаётся первому отказу прогона: прелоад исполняется в каждом файле, и в сотне копий итог утонул бы. */
export function standFailure(root: string, run: string): Error {
  if (isNoted(root, run, 'told')) {
    /* Без стека: вместе с ним Bun печатает и кусок исходника. */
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

/** Гасит стенд, когда прогонов не осталось. Последняя проверка — под замком: прогон мог принять стенд в последний миг. */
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
