import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const EXIT_TIMEOUT_MS = 2_000

/* Браузер Playwright живёт в его кэше либо приходит из образа; номер ревизии в пути меняется с версией Playwright. */
const BROWSER = /\/ms-playwright\/|chrome-headless-shell|\/usr\/lib\/chromium\//u

export const isBrowser = (argv: readonly string[]): boolean => BROWSER.test(argv[0] ?? '')
export const isPreview = (argv: readonly string[]): boolean =>
  argv.some((arg) => arg.endsWith('.output/server/index.mjs'))
export const isTestServer = (argv: readonly string[]): boolean =>
  argv.some((arg, index) => arg.includes('nuxt-stack') && argv[index + 1] === 'test:server')

/* `pkill -f` сравнивает всю командную строку и гасит заодно оболочку, в тексте которой стоит тот же образец. Здесь сверяются
   отдельные аргументы, и только у процессов этого чекаута. */
function findProcesses(root: string, matches: (argv: readonly string[]) => boolean): number[] {
  return readdirSync('/proc').flatMap((name) => {
    if (!/^\d+$/u.test(name)) return []
    try {
      const cwd = readlinkSync(`/proc/${name}/cwd`)
      if (cwd !== root && !cwd.startsWith(`${root}/`)) return []
      return matches(readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0')) ? [Number(name)] : []
    } catch {
      return [] /* процесс завершился между чтениями или принадлежит другому пользователю */
    }
  })
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name)
  } catch {
    /* уже завершился */
  }
}

/** Гасит процессы чекаута: SIGTERM, а тем, кто не вышел сам, — SIGKILL. */
export async function terminate(root: string, matches: (argv: readonly string[]) => boolean): Promise<void> {
  for (const pid of findProcesses(root, matches)) signal(pid, 'SIGTERM')
  const deadline = Date.now() + EXIT_TIMEOUT_MS
  while (Date.now() < deadline && findProcesses(root, matches).length > 0) {
    // oxlint-disable-next-line no-await-in-loop -- опрос до выхода процессов
    await delay(50)
  }
  for (const pid of findProcesses(root, matches)) signal(pid, 'SIGKILL')
}
