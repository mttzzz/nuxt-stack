import { spawn } from 'node:child_process'
import { join } from 'node:path'

const CLI = join(import.meta.dirname, '../../../src/cli/index.ts')

export interface Running {
  output: () => string
  /** Waits for text in the output; if the process exits earlier, it is an error with what it managed to write. */
  printed: (text: string) => Promise<void>
  kill: (signal: NodeJS.Signals) => void
  exited: Promise<number | null>
  pid: number
}

/**
 * A program in the project directory, as from its terminal. Without what our own run adds: with `JEST_WORKER_ID` from `bun test --parallel`
 * Playwright does not start, and with `GITHUB_ACTIONS` Bun prints every error twice.
 */
export function startProgram(
  cwd: string,
  command: string,
  args: readonly string[],
  env: Record<string, string | undefined> = {},
): Running {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, JEST_WORKER_ID: undefined, GITHUB_ACTIONS: undefined, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  const listeners = new Set<() => void>()
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk
      for (const listener of listeners) listener()
    })
  }
  const exited = new Promise<number | null>((resolve) => {
    child.on('close', (code) => {
      resolve(code)
      for (const listener of listeners) listener()
    })
  })
  return {
    output: () => output,
    printed: (text) =>
      new Promise((resolve, reject) => {
        const check = (): void => {
          if (output.includes(text)) resolve()
          else if (child.exitCode !== null) {
            reject(new Error(`процесс вышел с кодом ${child.exitCode}, не написав «${text}»:\n${output}`))
          }
        }
        listeners.add(check)
        check()
      }),
    kill: (signal) => child.kill(signal),
    exited,
    pid: child.pid ?? 0,
  }
}

export function startBun(cwd: string, args: readonly string[], env?: Record<string, string | undefined>): Running {
  return startProgram(cwd, process.execPath, args, env)
}

/** `nuxt-stack <command>` in the project directory. */
export function startCli(cwd: string, args: readonly string[], env: Record<string, string | undefined> = {}): Running {
  return startBun(cwd, [CLI, ...args], env)
}

export async function runCli(
  cwd: string,
  args: readonly string[],
  env: Record<string, string | undefined> = {},
): Promise<{ code: number | null; output: string }> {
  const running = startCli(cwd, args, env)
  return { code: await running.exited, output: running.output() }
}

/** A free port below those the system hands out itself: a neighbouring test's server that asks for any port would land there. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000)
    try {
      await Bun.serve({ port, fetch: () => new Response() }).stop(true)
      return port
    } catch {}
  }
}
