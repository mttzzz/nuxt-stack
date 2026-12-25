import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const EXIT_TIMEOUT_MS = 2_000

/* The Playwright browser is in its cache or comes from the image; the path's revision number changes with Playwright's version. */
const BROWSER = /\/ms-playwright\/|chrome-headless-shell|\/usr\/lib\/chromium\//u

export const isBrowser = (argv: readonly string[]): boolean => BROWSER.test(argv[0] ?? '')
export const isPreview = (argv: readonly string[]): boolean =>
  argv.some((arg) => arg.endsWith('.output/server/index.mjs'))
export const isTestServer = (argv: readonly string[]): boolean =>
  argv.some((arg, index) => arg.includes('nuxt-stack') && argv[index + 1] === 'test:server')

/** The environment the process was started with; empty if the process is already gone. */
export function environOf(pid: number): Record<string, string> {
  const env: Record<string, string> = {}
  try {
    for (const pair of readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')) {
      const eq = pair.indexOf('=')
      if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
    }
  } catch {
    /* already exited */
  }
  return env
}

/** The stand starts its build with this key; the value is the fingerprint of the sources. */
export const BUILD_KEY = 'TEST_STACK_BUILD'

/** Fingerprint of the sources the process is building the stand from. A build that a person started in this same checkout has none. */
export const standBuildOf = (argv: readonly string[], pid: number): string | undefined =>
  argv.some((arg, index) => /(?:^|\/)nuxt$/u.test(arg) && argv[index + 1] === 'build')
    ? environOf(pid)[BUILD_KEY]
    : undefined

/** The process command line split into arguments; empty if there is no process. */
export function argvOf(pid: number): string[] {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
  } catch {
    return []
  }
}

/** Live processes of this checkout. By separate arguments: `pkill -f` compares the whole command line and also shuts down a shell whose
 *  text contains the same pattern. */
export function processesOf(root: string): { pid: number; argv: string[] }[] {
  return readdirSync('/proc').flatMap((name) => {
    if (!/^\d+$/u.test(name)) return []
    try {
      const cwd = readlinkSync(`/proc/${name}/cwd`)
      if (cwd !== root && !cwd.startsWith(`${root}/`)) return []
      return [{ pid: Number(name), argv: readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0') }]
    } catch {
      return [] /* the process exited between reads or belongs to another user */
    }
  })
}

/** Who is listening on the port; does not see another user's processes. */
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
      return false /* the process exited between reads or belongs to another user */
    }
  })
  return pid === undefined ? undefined : Number(pid)
}

/* The process name is in parentheses and may itself contain parentheses and spaces: fields are counted from the last one. */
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
 * pid together with the start time: the system gives a freed pid to another process. `undefined`: there is
 * no process; a zombie counts as no process too. Process 1 counts only when it is the runner itself: in a pod
 * it gets the orphaned workers, and it lives longer than all of them.
 */
export function identify(pid: number): string | undefined {
  if (pid === 1 && !argvOf(pid).includes('test')) return undefined
  const { 0: state, 19: startedAt } = statOf(pid)
  return startedAt === undefined || state === 'Z' ? undefined : `${pid}-${startedAt}`
}

/** Runs a command, output to the stand log; returns the code. Not `spawnSync`: the holder must hear signals and watch runs meanwhile. */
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
    /* already exited */
  }
}

/** Shuts down the checkout's processes: SIGTERM, and SIGKILL for those that did not exit on their own. */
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
