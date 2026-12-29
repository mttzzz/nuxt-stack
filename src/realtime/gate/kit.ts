/* The real Centrifugo and the gate on free ports: for tests, for a portal's test stand and for `nuxt dev`. */

import { chmod, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { Subprocess } from 'bun'

import { onFreePorts } from './free-port.ts'

/** The image for the cluster is of the same version: `centrifugo/centrifugo:v6.10.6`. */
export const CENTRIFUGO_VERSION = '6.10.6'
const SHA256 = 'c268d2a0afd5e9633aa48e460346c33b50d99a066d803bc79ba0eec8209fc26d'
export const CENTRIFUGO_CONFIG = join(import.meta.dir, 'centrifugo.json')

const START_MS = 15_000

export interface RealtimeKitOptions {
  /** Portals and their keys, a list of two while a key is being changed. */
  portals: Readonly<Record<string, string | readonly string[]>>
  /** `from>to`: allowed to publish into the circles of another portal. */
  pairs?: readonly string[]
  /** Portals that have streams, and MiB of their histories; all of them with 16 when not given. */
  streams?: Readonly<Record<string, number>>
  /** With it there are two nodes behind one address; without it one node that keeps everything in its own memory. */
  redis?: string
  /** `Origin` of the pages; any by default. */
  origins?: readonly string[]
}

export interface KitProcess {
  readonly url: string
  readonly pid: number
  /** At once, as a machine that has died, or politely with `SIGTERM`; resolves when the process is gone. */
  kill: (signal?: 'SIGKILL' | 'SIGTERM') => Promise<void>
  /** Again, on the same port. */
  start: () => Promise<void>
  /** The last lines it has written. */
  output: () => string
}

export interface RealtimeKit {
  /** For a portal's server: `POST <gate>/v1/<call>`. */
  gate: string
  /** For the tab: `<url>/connection/websocket`, `/connection/http_stream`, `/connection/sse`, `/connection/emulation`. */
  url: string
  /** Of the server API, for a look from aside: `x-api-key: <apiKey>`. */
  api: string
  apiKey: string
  /** What the passes are signed with. */
  tokenSecret: string
  nodes: readonly KitProcess[]
  gateProcess: KitProcess
  stop: () => Promise<void>
}

const sha256 = (value: string | Uint8Array): string => new Bun.CryptoHasher('sha256').update(value).digest('hex')

/** The program of the pinned version from the cache of the machine, `~/.cache/nuxt-stack`; fetched when it is not there. */
export async function centrifugoProgram(): Promise<string> {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('Centrifugo для тестов есть только под linux x64: запускайте в дорожке')
  }
  const cache = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'nuxt-stack')
  const program = join(cache, `centrifugo-${CENTRIFUGO_VERSION}`)
  if (await Bun.file(program).exists()) return program

  const name = `centrifugo_${CENTRIFUGO_VERSION}_linux_amd64.tar.gz`
  const response = await fetch(
    `https://github.com/centrifugal/centrifugo/releases/download/v${CENTRIFUGO_VERSION}/${name}`,
  )
  if (!response.ok) throw new Error(`${name}: HTTP ${String(response.status)}`)
  const archive = await response.bytes()
  if (sha256(archive) !== SHA256) throw new Error(`${name}: чужая сумма`)
  const found = (await new Bun.Archive(archive).files('centrifugo')).get('centrifugo')
  if (found === undefined) throw new Error(`${name}: внутри нет программы`)

  /* Whole or not at all: another process may be fetching it or already starting it. */
  await mkdir(cache, { recursive: true })
  const own = await mkdtemp(join(cache, 'fetch-'))
  try {
    const file = join(own, 'centrifugo')
    await Bun.write(file, found)
    await chmod(file, 0o755)
    await rename(file, program)
  } finally {
    await rm(own, { recursive: true, force: true })
  }
  return program
}

const local = (port: number): string => `http://127.0.0.1:${String(port)}`

async function whenUp({ url, isUp }: ProcessOptions, child: Subprocess, output: () => string): Promise<void> {
  const deadline = Date.now() + START_MS
  for (;;) {
    /* oxlint-disable-next-line no-await-in-loop -- asked until it is up */
    if (await isUp(output()).catch(() => false)) return
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`${url} не отвечает:\n${output()}`)
    /* oxlint-disable-next-line no-await-in-loop */
    await Bun.sleep(20)
  }
}

interface ProcessOptions {
  command: string[]
  env: Record<string, string>
  url: string
  /** Asked for what only this very process can answer: where its port has been taken, a neighbour's health is as good as its own. */
  isUp: (output: string) => Promise<boolean>
}

async function run(options: ProcessOptions): Promise<KitProcess> {
  const { command, env, url } = options
  let child: Subprocess<'ignore', 'pipe', 'pipe'>
  let output = ''
  async function start(): Promise<void> {
    output = ''
    child = Bun.spawn(command, { env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    for (const stream of [child.stdout, child.stderr]) void collect(stream)
    async function collect(stream: ReadableStream<Uint8Array>): Promise<void> {
      const decoder = new TextDecoder()
      for await (const chunk of stream) output = (output + decoder.decode(chunk, { stream: true })).slice(-20_000)
    }
    await whenUp(options, child, () => output)
  }
  await start()
  return {
    url,
    get pid() {
      return child.pid
    },
    async kill(signal = 'SIGKILL') {
      child.kill(signal)
      await child.exited
    },
    start,
    output: () => output,
  }
}

/** One address for several nodes, a node for each connection in turn, the dead ones too: as in a cluster in the first seconds. */
async function share(ports: readonly number[]): Promise<{ port: number; close: () => void }> {
  let turn = 0
  const open = new Set<Socket>()
  const server = createServer((socket) => {
    const node = connect(ports[turn++ % ports.length]!, '127.0.0.1')
    for (const [end, other] of [
      [socket, node],
      [node, socket],
    ] as const) {
      open.add(end)
      end.setNoDelay(true)
      end.on('error', () => other.destroy())
      end.on('close', () => {
        open.delete(end)
        other.destroy()
      })
    }
    socket.pipe(node).pipe(socket)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('нет порта')
  return {
    port: address.port,
    close() {
      server.close()
      for (const socket of open) socket.destroy()
    },
  }
}

export async function startRealtime({
  portals,
  pairs = [],
  streams = Object.fromEntries(Object.keys(portals).map((name) => [name, 16])),
  redis,
  origins = ['*'],
}: RealtimeKitOptions): Promise<RealtimeKit> {
  const program = await centrifugoProgram()
  const apiKey = crypto.randomUUID()
  const tokenSecret = crypto.randomUUID()
  const prefix = `realtime-kit-${crypto.randomUUID()}`
  const processes: KitProcess[] = []
  const closers: (() => void)[] = []
  /* A test that was cut off does not leave them behind. */
  const killAll = (): void => {
    for (const { pid } of processes) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* Gone already. */
      }
    }
  }
  process.once('exit', killAll)

  async function stop(): Promise<void> {
    process.off('exit', killAll)
    for (const close of closers) close()
    await Promise.all(processes.map((started) => started.kill()))
  }

  async function node(port: number, api: number): Promise<{ port: number; api: number; process: KitProcess }> {
    const started = await run({
      command: [program, '-c', CENTRIFUGO_CONFIG],
      env: {
        CENTRIFUGO_HTTP_SERVER_PORT: String(port),
        CENTRIFUGO_HTTP_SERVER_INTERNAL_PORT: String(api),
        CENTRIFUGO_HTTP_SERVER_ADDRESS: '127.0.0.1',
        CENTRIFUGO_HTTP_API_KEY: apiKey,
        CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY: tokenSecret,
        CENTRIFUGO_CLIENT_ALLOWED_ORIGINS: origins.join(' '),
        CENTRIFUGO_ENGINE_TYPE: redis === undefined ? 'memory' : 'redis',
        CENTRIFUGO_ENGINE_REDIS_PREFIX: prefix,
        ...(redis !== undefined && { CENTRIFUGO_ENGINE_REDIS_ADDRESS: redis }),
        GOMAXPROCS: '2',
      },
      url: local(port),
      isUp: async () => {
        const headers = { 'x-api-key': apiKey, 'content-type': 'application/json' }
        return (await fetch(`${local(api)}/api/info`, { method: 'POST', headers, body: '{}' })).ok
      },
    })
    processes.push(started)
    return { port, api, process: started }
  }

  try {
    const nodes = await Promise.all(Array.from({ length: redis === undefined ? 1 : 2 }, () => onFreePorts(2, node)))
    const [url, api] = await Promise.all([share(nodes.map(({ port }) => port)), share(nodes.map((each) => each.api))])
    closers.push(url.close, api.close)

    const gateProcess = await onFreePorts(1, (port) =>
      run({
        command: [process.execPath, join(import.meta.dir, 'main.ts')],
        env: {
          PORT: String(port),
          GATE_CENTRIFUGO_URL: local(api.port),
          GATE_CENTRIFUGO_KEY: apiKey,
          GATE_CENTRIFUGO_NODES: String(nodes.length),
          GATE_TOKEN_SECRET: tokenSecret,
          GATE_PAIRS: pairs.join(' '),
          GATE_STREAMS: Object.entries(streams)
            .map(([name, mib]) => `${name}:${String(mib)}`)
            .join(' '),
          ...Object.fromEntries(
            Object.entries(portals).map(([name, own]) => [
              `GATE_KEY_${name.toUpperCase().replaceAll('-', '_')}`,
              [own]
                .flat()
                .map((key) => sha256(key))
                .join(','),
            ]),
          ),
        },
        url: local(port),
        isUp: async (output) =>
          output.includes(`порт ${String(port)},`) && (await fetch(`${local(port)}/health/ready`)).ok,
      }),
    )
    processes.push(gateProcess)
    return {
      gate: gateProcess.url,
      url: local(url.port),
      api: local(api.port),
      apiKey,
      tokenSecret,
      nodes: nodes.map((each) => each.process),
      gateProcess,
      stop,
    }
  } catch (error) {
    await stop()
    throw error
  }
}
