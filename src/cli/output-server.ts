/* A BUILD STARTED TO GET RESPONSES: the server from `.output` on a free port. It sends no events
   to Sentry and takes no jobs from the queue. */

import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { isOutdated, isStandOutput } from '../test/stack/build.ts'
import type { TestStack } from '../test/stack/index.ts'
import { timing } from './site.ts'

const STACK_FILE = 'test/stack.ts'
const OUTPUT = '.output'
/* A fake key is enough: it is needed for the Sentry marks, without which the browser files get different names. */
const BUILD_COMMAND = 'SENTRY_AUTH_TOKEN=none SENTRY_DEFERRED_UPLOAD_FILE=.tmp/maps.json bun run build'

/** Nothing to compare against: there is no build of the current sources. */
export class NotBuiltError extends Error {
  constructor(reason: string) {
    super(`${reason}. Соберите, как выкатка: ${BUILD_COMMAND}`)
  }
}

/* The environment in which the project starts the build for tests: it has no real keys, and with none of their own variables some projects
   do not start. What the rollout sets for production and is visible in the page comes from the environment of the command itself. */
async function environment(root: string): Promise<NodeJS.ProcessEnv> {
  const file = resolve(root, STACK_FILE)
  let project: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' }
  if (existsSync(file)) {
    const { default: stack }: { default: TestStack } = await import(file)
    project = stack.previewEnv()
  }
  return {
    ...project,
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^NUXT_(?:APP|PUBLIC)_/u.test(key))),
    PORT: '0',
    NO_COLOR: '1',
    SENTRY_DISABLED: '1',
    NUXT_TEST_MODE: '1',
    /* The server would take a file of a previous build from the production bucket, and a missing file
       would look like its own. */
    NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM: '',
  }
}

/** URLs of everything the build serves as a file. */
function publicFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.(?:br|gz|zst)$/u.test(entry.name))
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('_nuxt/builds/'))
    .map((path) => path.replace(/(?:^|\/)index\.html$/u, '').replaceAll(/[#%?]/gu, encodeURIComponent))
    .map((path) => new URL(`http://site/${path}`).pathname)
}

/** What the production site is compared against: the build at hand or another site. */
export interface Target {
  /** What it was called. */
  address: string
  /** Where requests go. */
  url: string
  /** File URLs; no such list can be obtained from a foreign site, there they are found by following links. */
  files: string[]
  stop: () => void
}

/** Starts the project's build or the one whose directory was named; everything the server writes goes to the `log` file. */
export async function startOutput(root: string, named: string | undefined, log: string): Promise<Target> {
  const output = named ?? OUTPUT
  const cwd = resolve(root, output)
  if (!existsSync(join(cwd, 'server/index.mjs'))) throw new NotBuiltError(`${output}: собранного сервера нет`)
  /* A previous build would match the production site and pass itself off as new. A named directory can be
     anyone's, the project sources are no measure for it. */
  if (named === undefined && isOutdated(root)) throw new NotBuiltError(`${output}: исходники новее сборки`)
  if (named === undefined && isStandOutput(root)) throw new NotBuiltError(`${output}: это сборка тестового стенда`)
  const env = await environment(root)
  mkdirSync(dirname(log), { recursive: true })
  const sink = openSync(log, 'w')
  /* From the build directory, as in the image: from the project root Bun would read its `.env`. */
  const server = spawn(process.execPath, ['server/index.mjs'], { cwd, env, stdio: ['ignore', sink, sink] })
  closeSync(sink)
  const stop = (): void => {
    server.kill('SIGKILL')
  }
  /* If the command is interrupted, the server does not stay alive without it. */
  process.once('exit', stop)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(2))

  const deadline = Date.now() + timing.startMs
  async function listening(): Promise<string> {
    const text = readFileSync(log, 'utf8')
    const port = /Listening on:? \S*:(?<port>\d+)\D/u.exec(text)?.groups?.port
    if (port !== undefined) return `http://127.0.0.1:${port}`
    if (server.exitCode !== null || server.signalCode !== null || Date.now() > deadline) {
      stop()
      throw new Error(`${output}: сервер не начал отвечать, журнал — ${log}`, { cause: text.trim().slice(-1_000) })
    }
    await delay(50)
    return listening()
  }
  return { address: output, url: await listening(), files: publicFiles(join(cwd, 'public')), stop }
}
