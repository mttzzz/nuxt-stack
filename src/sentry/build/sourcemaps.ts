import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { useLogger } from '@nuxt/kit'
import type { SentryVitePluginOptions } from '@sentry/vite-plugin'
import type { Nuxt } from 'nuxt/schema'

import { addServerMaps } from './server-maps.ts'

/* SOURCE MAPS of the browser and of the server in Sentry; they end up neither in the image nor on the CDN.
   `SENTRY_AUTH_TOKEN` is required, without it there are no maps.

   The build itself does not call Sentry: once the browser part is written, a separate process (upload.ts) uploads
   its maps in parallel with the rest of the build, then those of the server, when the build closes the process's
   input. Usually the build waits for its end. With `SENTRY_DEFERRED_UPLOAD_FILE` nobody waits, and the files next to
   the path from the variable are a contract with the rollout process, which does:
     <path>        manifest; it holds no token, the token stays in the environment
     <path>.log    uploader output
     <path>.pid    PID of the shell, which is also the process group leader
     <path>.exit   exit code: 0 means uploaded
   An upload failure breaks neither the build nor the rollout.

   `SENTRY_UPLOAD_TARGETS` names more stores for the same maps. They change neither the exit code nor, beyond a
   bound of their own, the length of the upload. */

export interface UploadIdentity {
  org: string
  project: string
  release: string | undefined
}

export interface UploadTarget {
  url: string
  org: string
  /** The variable that holds the token: the token itself is written nowhere. */
  tokenFrom: string
  /** The bound of its own: a rollout waits for the uploader. */
  timeoutMs: number
}

export interface UploadManifest {
  version: 1
  org: string
  project: string
  release?: { name: string; setCommits: { auto: true; ignoreMissing: true }; deploy: { env: string } }
  /** `SENTRY_URL` of the build: a self-hosted Sentry server. */
  url?: string
  /** Browser build directories. */
  dirs: string[]
  /** Server chunks with their maps. Complete once the uploader's input is closed; absent if the build did not get that far. */
  serverDir?: string
  /** `SENTRY_UPLOAD_TARGETS`: other stores the same maps go to. */
  targets?: UploadTarget[]
}

const TARGET_TIMEOUT_MS = 60_000
/* Of the build that waits: a store that is silent must not keep it. */
const WAIT_MS = 300_000

/** `https://errors.example.com my-org ERRORS_TOKEN`, several through a comma or on lines of their own. */
export function parseTargets(text: string, warn: (text: string) => void): UploadTarget[] {
  const targets: UploadTarget[] = []
  for (const [index, line] of text
    .split(/[,\n]/u)
    .filter((item) => item.trim())
    .entries()) {
    const [address = '', org, tokenFrom = '', ...rest] = line.trim().split(/\s+/u)
    const url = URL.parse(address)
    const isAddress = url !== null && /^https?:$/u.test(url.protocol) && !url.username && !url.password
    if (isAddress && org !== undefined && /^[A-Z_][\dA-Z_]*$/u.test(tokenFrom) && rest.length === 0) {
      targets.push({ url: url.href.replace(/\/$/u, ''), org, tokenFrom, timeoutMs: TARGET_TIMEOUT_MS })
    } else {
      /* Not quoted: the token itself may stand there. */
      warn(
        `SENTRY_UPLOAD_TARGETS, цель ${String(index + 1)} пропущена: нужны адрес, организация и ИМЯ переменной с токеном через пробел`,
      )
    }
  }
  return targets
}

function releaseOptions(name: string): NonNullable<UploadManifest['release']> {
  return { name, setCommits: { auto: true, ignoreMissing: true }, deploy: { env: 'production' } }
}

/** The Sentry plugin only writes a debug-id into the chunks of the server: Sentry uses it to find the map. The files of the browser carry nothing,
 *  their ids are made of their names (../debug-id.ts).
 *  It never writes the release number there (`inject`): that would change the chunks on every rollout. */
const pluginOptions = ({ org, project, release }: UploadIdentity): SentryVitePluginOptions => ({
  org,
  project,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: true,
  telemetry: false,
  sourcemaps: { upload: false, delete: false },
  release: { name: release, inject: false, create: false, finalize: false, setCommits: false, deploy: false },
})

/* `$0` is bun, `$1` the uploader, `$2` the manifest. */
const WRAPPER = '"$0" "$1" "$2"; code=$?; rm -rf "$TMPDIR"; echo $code > "$2.exit"'

/* Everything the uploader and those it starts put aside: a killed one cannot clear it away. */
const tempOf = (file: string): string => `${file}.tmp`

export interface Upload {
  file: string
  pid: number | undefined
  /** Tells the uploader: the server part is ready. The end of the build tells the same. */
  finish: () => void
  /** The uploader is gone. */
  ended: Promise<unknown>
}

export function startUpload(file: string, manifest: UploadManifest): Upload {
  /* Not earlier: Nuxt empties its own directory at the start of a build. */
  mkdirSync(tempOf(file), { recursive: true })
  const log = openSync(`${file}.log`, 'a')
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  /* Its own session and output to a file: the build may finish earlier, and a CI step waits as long as at least
     one process holds its pipe. The uploader is TypeScript from node_modules, only Bun runs it. */
  const child = spawn(
    '/bin/sh',
    [
      '-c',
      WRAPPER,
      process.versions.bun ? process.execPath : 'bun',
      fileURLToPath(new URL('upload.ts', import.meta.url)),
      file,
    ],
    { detached: true, env: { ...process.env, TMPDIR: tempOf(file) }, stdio: ['pipe', log, log] },
  )
  closeSync(log)
  const ended = new Promise((end) => {
    child.once('exit', end)
    child.once('error', (error) => {
      writeFileSync(`${file}.exit`, '1\n')
      useLogger('nuxt-stack').warn(`Карты исходников в Sentry не загружены: ${error.message}`)
      end(error)
    })
  })
  child.unref()
  if (child.pid !== undefined) writeFileSync(`${file}.pid`, `${String(child.pid)}\n`)
  return { file, pid: child.pid, finish: () => child.stdin?.end(), ended }
}

/** Waits for the uploader and shows its log; whatever becomes of it, the build goes on. */
export async function awaitUpload({ file, pid, ended }: Upload, waitMs = WAIT_MS): Promise<void> {
  const logger = useLogger('nuxt-stack')
  let timer: ReturnType<typeof setTimeout> | undefined
  const isSilent = await Promise.race([
    ended.then(() => false),
    new Promise<boolean>((give) => {
      timer = setTimeout(() => give(true), waitMs)
    }),
  ])
  clearTimeout(timer)
  /* The whole group: the shell, the uploader and those it has started for other stores. */
  if (isSilent && pid !== undefined) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* It has ended this very moment. */
    }
  }
  /* The shell may have been killed by someone else, and then it has neither cleared away nor written the code. */
  rmSync(tempOf(file), { recursive: true, force: true, maxRetries: 5 })
  const exit = `${file}.exit`
  logger.info(readFileSync(`${file}.log`, 'utf8').trim())
  if (isSilent) logger.warn(`Карты исходников в Sentry не загружены: нет ответа за ${String(waitMs / 1000)} с`)
  else if (!existsSync(exit) || readFileSync(exit, 'utf8').trim() !== '0') {
    logger.warn('Карты исходников в Sentry не загружены, причина выше')
  }
}

export function setupSourcemaps(nuxt: Nuxt, identity: UploadIdentity): void {
  nuxt.options.sourcemap.server = false
  if (!process.env.SENTRY_AUTH_TOKEN) return

  /* No link to the map in the chunk itself. Nuxt uses `vite.build.sourcemap` in preference to `sourcemap.client`. */
  nuxt.options.sourcemap.client = 'hidden'
  nuxt.options.vite.build = { ...nuxt.options.vite.build, sourcemap: 'hidden' }
  /* The Sentry CLI inside the plugin sends its own telemetry, and the plugin option doesn't turn it off. */
  process.env.SENTRY_CLI_NO_TELEMETRY ??= '1'

  const { buildDir } = nuxt.options
  const serverDir = join(buildDir, 'dist/server-maps')
  addServerMaps(nuxt, pluginOptions(identity), serverDir)

  const deferred = process.env.SENTRY_DEFERRED_UPLOAD_FILE?.trim()
  const file = deferred ? resolve(deferred) : join(buildDir, 'sentry-upload/maps.json')
  /* Files of the previous build: whoever is waiting would take its exit code for the current one. */
  for (const suffix of ['.exit', '.pid', '.tmp']) rmSync(`${file}${suffix}`, { recursive: true, force: true })
  rmSync(serverDir, { recursive: true, force: true })

  const logger = useLogger('nuxt-stack')
  const { org, project, release } = identity
  const url = process.env.SENTRY_URL?.trim()
  const targets = parseTargets(process.env.SENTRY_UPLOAD_TARGETS ?? '', (text) => logger.warn(text))
  let upload: Upload | undefined
  nuxt.hook('nitro:init', ({ hooks }) => {
    hooks.hook('compiled', async () => {
      upload?.finish()
      if (upload && !deferred) await awaitUpload(upload)
    })
  })
  nuxt.options.vite.plugins = [
    ...(nuxt.options.vite.plugins ?? []),
    {
      name: 'nuxt-stack:sentry-upload',
      apply: 'build',
      applyToEnvironment: ({ name }) => name === 'client',
      writeBundle: {
        order: 'post',
        handler({ dir }) {
          if (dir === undefined) return
          upload = startUpload(file, {
            version: 1,
            org,
            project,
            ...(release && { release: releaseOptions(release) }),
            ...(url && { url }),
            dirs: [resolve(dir)],
            serverDir,
            ...(targets.length > 0 && { targets }),
          })
          if (deferred) {
            logger.info(
              `Карты исходников грузятся в Sentry отдельным процессом ${String(upload.pid)}, журнал ${file}.log`,
            )
          }
        },
      },
    },
  ]
  /* The uploader needs the maps on disk, and Nitro copies them along with the chunks. The hook runs right after
     the copying, before the server's list of public files is built. Compressed copies of a map lie next to it. */
  nuxt.hook('nitro:build:public-assets', async ({ options: { output } }) => {
    const files = await readdir(output.publicDir, { recursive: true })
    const maps = files.filter((name) => /\.map(?:\.(?:gz|br|zst))?$/u.test(name))
    await Promise.all(maps.map(async (name) => rm(join(output.publicDir, name))))
  })
}
