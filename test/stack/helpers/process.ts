import { spawn } from 'node:child_process'
import { join } from 'node:path'

const CLI = join(import.meta.dirname, '../../../src/cli/index.ts')

export interface Running {
  output: () => string
  /** Ждёт текст в выводе; процесс вышел раньше — ошибка с тем, что он успел написать. */
  printed: (text: string) => Promise<void>
  kill: (signal: NodeJS.Signals) => void
  exited: Promise<number | null>
  pid: number
}

/** Программа на Bun в каталоге проекта. */
export function startBun(cwd: string, args: readonly string[], env: Record<string, string | undefined> = {}): Running {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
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

/** `nuxt-stack <команда>` в каталоге проекта. */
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

/** Свободный порт. */
export async function freePort(): Promise<number> {
  const server = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = server
  await server.stop(true)
  return port ?? 0
}
