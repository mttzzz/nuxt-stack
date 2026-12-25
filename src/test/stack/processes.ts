import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const EXIT_TIMEOUT_MS = 2_000

/* Браузер Playwright живёт в его кэше либо приходит из образа; номер ревизии в пути меняется с версией Playwright. */
const BROWSER = /\/ms-playwright\/|chrome-headless-shell|\/usr\/lib\/chromium\//u

export const isBrowser = (argv: readonly string[]): boolean => BROWSER.test(argv[0] ?? '')
export const isPreview = (argv: readonly string[]): boolean =>
  argv.some((arg) => arg.endsWith('.output/server/index.mjs'))
export const isTestServer = (argv: readonly string[]): boolean =>
  argv.some((arg, index) => arg.includes('nuxt-stack') && argv[index + 1] === 'test:server')

/** Окружение, с которым процесс запустили; процесса уже нет — пусто. */
export function environOf(pid: number): Record<string, string> {
  const env: Record<string, string> = {}
  try {
    for (const pair of readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')) {
      const eq = pair.indexOf('=')
      if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
    }
  } catch {
    /* уже завершился */
  }
  return env
}

/** С этим ключом стенд запускает свою сборку; значение — отпечаток исходников. */
export const BUILD_KEY = 'TEST_STACK_BUILD'

/** Отпечаток исходников, из которых процесс собирает стенд. У сборки, которую в этом же чекауте запустил человек, его нет. */
export const standBuildOf = (argv: readonly string[], pid: number): string | undefined =>
  argv.some((arg, index) => /(?:^|\/)nuxt$/u.test(arg) && argv[index + 1] === 'build')
    ? environOf(pid)[BUILD_KEY]
    : undefined

/** Командная строка процесса по аргументам; процесса нет — пусто. */
export function argvOf(pid: number): string[] {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
  } catch {
    return []
  }
}

/** Живые процессы этого чекаута. По отдельным аргументам: `pkill -f` сравнивает всю командную строку и гасит заодно оболочку, в тексте
 *  которой стоит тот же образец. */
export function processesOf(root: string): { pid: number; argv: string[] }[] {
  return readdirSync('/proc').flatMap((name) => {
    if (!/^\d+$/u.test(name)) return []
    try {
      const cwd = readlinkSync(`/proc/${name}/cwd`)
      if (cwd !== root && !cwd.startsWith(`${root}/`)) return []
      return [{ pid: Number(name), argv: readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0') }]
    } catch {
      return [] /* процесс завершился между чтениями или принадлежит другому пользователю */
    }
  })
}

/** Кто слушает порт; процессов другого пользователя не видит. */
export function listenerOf(port: number): number | undefined {
  const suffix = `:${port.toString(16).toUpperCase().padStart(4, '0')}`
  const inode = ['/proc/net/tcp', '/proc/net/tcp6']
    .flatMap((table) => (existsSync(table) ? readFileSync(table, 'utf8').split('\n') : []))
    .map((line) => line.trim().split(/\s+/u))
    .find(({ 1: address, 3: state }) => address?.endsWith(suffix) && state === '0A')?.[9]
  if (inode === undefined) return undefined
  const pid = readdirSync('/proc').find((name) => {
    try {
      const links = /^\d+$/u.test(name) ? readdirSync(`/proc/${name}/fd`) : []
      return links.some((link) => readlinkSync(`/proc/${name}/fd/${link}`) === `socket:[${inode}]`)
    } catch {
      return false /* процесс завершился между чтениями или принадлежит другому пользователю */
    }
  })
  return pid === undefined ? undefined : Number(pid)
}

/* Имя процесса стоит в скобках и само бывает со скобками и пробелами: поля отсчитываются от последней. */
function statOf(pid: number): string[] {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  } catch {
    return []
  }
}

export const parentOf = (pid: number): number => Number(statOf(pid)[1] ?? 0)

/**
 * pid вместе со временем старта: освободившийся pid система отдаёт другому процессу. `undefined` — процесса нет; зомби — тоже нет. Процесс 1
 * считается, только когда раннер — он сам: в поде ему достаются осиротевшие воркеры, а живёт он дольше всех.
 */
export function identify(pid: number): string | undefined {
  if (pid === 1 && !argvOf(pid).includes('test')) return undefined
  const { 0: state, 19: startedAt } = statOf(pid)
  return startedAt === undefined || state === 'Z' ? undefined : `${pid}-${startedAt}`
}

/** Команда с выводом в журнал стенда; отдаёт код. Не `spawnSync`: пока она идёт, держатель слышит сигналы и следит за прогонами. */
export async function execute(
  root: string,
  env: Record<string, string>,
  command: string,
  args: readonly string[],
): Promise<number | null> {
  const [code]: (number | null)[] = await once(spawn(command, args, { cwd: root, env, stdio: 'inherit' }), 'exit')
  return code ?? null
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name)
  } catch {
    /* уже завершился */
  }
}

/** Гасит процессы чекаута: SIGTERM, а тем, кто не вышел сам, — SIGKILL. */
export async function terminate(
  root: string,
  matches: (argv: readonly string[], pid: number) => boolean,
): Promise<void> {
  const found = () => processesOf(root).filter(({ argv, pid }) => matches(argv, pid))
  for (const { pid } of found()) signal(pid, 'SIGTERM')
  const deadline = Date.now() + EXIT_TIMEOUT_MS
  while (Date.now() < deadline && found().length > 0) {
    await delay(50)
  }
  for (const { pid } of found()) signal(pid, 'SIGKILL')
}
