/* A MAC WITH THE SIMULATOR OF iOS, reached over ssh. Which one it is and where its things lie, only the environment knows. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const VARIABLES = {
  host: 'NUXT_STACK_IOS_MAC',
  folder: 'NUXT_STACK_IOS_FOLDER',
  xcode: 'NUXT_STACK_IOS_XCODE',
} as const

export interface MacPlace {
  /** The name ssh knows it by. */
  host: string
  /** With `sims`, the set of devices, and `WebDriverAgentRunner-Runner.app`. A relative path counts from the home folder there. */
  folder: string
  /** `…/Xcode.app/Contents/Developer`, by the same rule. */
  xcode: string
  /** A command that runs the command after it while it holds the Mac: others work there too. */
  lock: string | undefined
}

/** Where the Mac is, or the names of the variables that do not say it. */
export function macPlace(env: Readonly<Record<string, string | undefined>> = process.env): MacPlace | string[] {
  const missing = Object.values(VARIABLES).filter((name) => !env[name])
  if (missing.length > 0) return missing
  return {
    host: env[VARIABLES.host]!,
    folder: env[VARIABLES.folder]!,
    xcode: env[VARIABLES.xcode]!,
    lock: env.NUXT_STACK_IOS_LOCK || undefined,
  }
}

const SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15']
/** Below this a device that grows would fill the disk of a Mac others work on. */
const LEAST_FREE_GB = 10

export const quoted = (word: string): string => `'${word.replaceAll("'", String.raw`'\''`)}'`

/** What the Mac has been asked for and has not done. */
export class MacError extends Error {}

export interface Mac {
  /** Runs a script of bash there, in the folder; `simctl` in it is the simulator's own command on our set of devices. */
  run: (script: string, seconds?: number) => Promise<string>
  /** `here`: ports of this machine that lead to `there` on the Mac. `back`: for ports of this machine, ports of the Mac that lead to them. */
  tunnel: (ports: { there: readonly number[]; back: readonly number[] }) => Promise<Tunnel>
  /** Gives the Mac back. */
  release: () => Promise<void>
}

export interface Tunnel {
  here: number[]
  back: number[]
  close: () => void
}

/** A port nobody listens on: ssh takes no zero for its own side. */
function freePort(): number {
  const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = listener
  listener.stop(true)
  return port
}

/* Holds the lock for as long as this process lives: the command under it waits for the end of a pipe. Not of its input, which a shell
   takes away from what it runs in the background. */
async function hold(lock: string): Promise<() => Promise<void>> {
  const holder = spawn('sh', ['-c', `${lock} sh -c 'echo held; exec cat <&3 >/dev/null'`], {
    stdio: ['ignore', 'pipe', 'inherit', 'pipe'],
  })
  const ended = once(holder, 'close')
  let said = ''
  const isHeld = new Promise<boolean>((resolve) => {
    holder.stdout!.on('data', (chunk: Buffer) => {
      said += String(chunk)
      if (/^held$/mu.test(said)) resolve(true)
    })
    void ended.then(() => resolve(false))
  })
  if (!(await isHeld)) throw new MacError(`замок Mac не взят: ${lock}`)
  return async () => {
    holder.stdio[3]!.destroy()
    await ended
  }
}

export async function openMac({ host, folder, xcode, lock }: MacPlace): Promise<Mac> {
  const prelude = `cd ~ && export DEVELOPER_DIR="$(cd ${quoted(xcode)} && pwd)" && mkdir -p ${quoted(folder)}/sims && cd ${quoted(folder)} || exit 90
simctl() { xcrun simctl --set "$PWD/sims" "$@"; }
`
  async function run(script: string, seconds = 60): Promise<string> {
    const process = Bun.spawn(['ssh', ...SSH, host, 'bash -s'], {
      stdin: new Blob([prelude, script, '\n']),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: seconds * 1_000,
    })
    const [out, said, code] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
      process.exited,
    ])
    if (code === 0) return out.trim()
    const why = process.signalCode === null ? `код ${String(code)}` : `не кончилось за ${String(seconds)} с`
    throw new MacError(`Mac ${host}, ${why}: ${script.trim().split('\n')[0]!.slice(0, 120)}\n${said.slice(-500)}`)
  }

  const release = lock === undefined ? async (): Promise<void> => {} : await hold(lock)
  try {
    const free = Number(await run(`df -g sims | tail -1 | awk '{ print $4 }'`))
    if (free < LEAST_FREE_GB)
      throw new MacError(`на Mac свободно ${String(free)} ГБ, нужно хотя бы ${String(LEAST_FREE_GB)}`)
  } catch (error) {
    await release()
    throw error
  }

  return {
    run,
    release,
    async tunnel({ there, back }) {
      const here = there.map(freePort)
      const process = spawn(
        'ssh',
        [
          ...SSH,
          '-N',
          '-o',
          'ExitOnForwardFailure=yes',
          ...there.flatMap((port, index) => ['-L', `127.0.0.1:${String(here[index])}:127.0.0.1:${String(port)}`]),
          ...back.flatMap((port) => ['-R', `127.0.0.1:0:127.0.0.1:${String(port)}`]),
          host,
        ],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      )
      let said = ''
      /* The Mac picks the ports of its side, and ssh says which: a port of a neighbour is never in the way. */
      const given = await new Promise<Map<number, number>>((resolve, reject) => {
        const ports = new Map<number, number>()
        process.stderr.on('data', (chunk: Buffer) => {
          said += String(chunk)
          for (const { groups } of said.matchAll(
            /Allocated port (?<port>\d+) for remote forward to [^\s:]+:(?<to>\d+)/gu,
          )) {
            ports.set(Number(groups!.to), Number(groups!.port))
          }
          if (ports.size === back.length) resolve(ports)
        })
        process.on('close', () => reject(new MacError(`туннель к Mac не открылся: ${said.slice(-300)}`)))
      })
      return { here, back: back.map((port) => given.get(port)!), close: () => void process.kill() }
    },
  }
}
