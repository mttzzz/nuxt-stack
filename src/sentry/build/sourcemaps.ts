import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { useLogger } from '@nuxt/kit'
import { type SentryVitePluginOptions, sentryVitePlugin } from '@sentry/vite-plugin'
import type { Nuxt } from 'nuxt/schema'

import { addServerMaps } from './server-maps.ts'

/* SOURCE MAPS of the browser and of the server in Sentry; they end up neither in the image nor on the CDN.
   `SENTRY_AUTH_TOKEN` is required, without it there are no maps.

   Usually the Sentry plugin uploads them inside the build, and the build waits for Sentry.
   With `SENTRY_DEFERRED_UPLOAD_FILE` the build does not call Sentry: once the browser part is written,
   a separate process (upload.ts) uploads its maps in parallel with the rest of the build, then those of
   the server, when the build closes the process's input.

   The files next to the path from the variable are a contract with the rollout process,
   which waits for the upload to finish:
     <path>        manifest; it holds no token, the token stays in the environment
     <path>.log    uploader output
     <path>.pid    PID of the shell, which is also the process group leader
     <path>.exit   exit code: 0 means uploaded
   An upload failure breaks neither the build nor the rollout.

   `SENTRY_UPLOAD_TARGETS` names more stores for the same maps, for the deferred upload only. They change
   neither the exit code nor, beyond a bound of their own, the length of the upload. */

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

/** The Sentry plugin of the browser or the server build. In deferred mode it only writes a debug-id into the chunks:
 *  Sentry uses it to find the map.
 *  It never writes the release number into chunks (`inject`): that would change their names
 *  on every rollout, and `Sentry.init` gets it anyway. */
function pluginOptions(
  { org, project, release }: UploadIdentity,
  { deferred, server }: { deferred: boolean; server: boolean },
): SentryVitePluginOptions {
  return {
    org,
    project,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    silent: true,
    telemetry: false,
    sourcemaps: deferred ? { upload: false, delete: false } : { delete: true },
    release:
      deferred || server
        ? { name: release, inject: false, create: false, finalize: false, setCommits: false, deploy: false }
        : { inject: false, ...(release && releaseOptions(release)) },
  }
}

/* `$0` is bun, `$1` the uploader, `$2` the manifest. */
const WRAPPER = '"$0" "$1" "$2"; echo $? > "$2.exit"'

/** Returns a function that tells the uploader: the server part is ready. The end of the build tells the same. */
function startUpload(file: string, manifest: UploadManifest): () => void {
  const logger = useLogger('nuxt-stack')
  const log = openSync(`${file}.log`, 'a')
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  /* Its own session and output to a file: the build finishes earlier, and a CI step waits as long as at least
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
    { detached: true, stdio: ['pipe', log, log] },
  )
  closeSync(log)
  child.once('error', (error) => {
    writeFileSync(`${file}.exit`, '1\n')
    logger.warn(`Карты исходников в Sentry не загружены: ${error.message}`)
  })
  child.unref()
  if (child.pid !== undefined) {
    writeFileSync(`${file}.pid`, `${String(child.pid)}\n`)
    logger.info(`Карты исходников грузятся в Sentry отдельным процессом ${String(child.pid)}, журнал ${file}.log`)
  }
  return () => {
    child.stdin?.end()
  }
}

export function setupSourcemaps(nuxt: Nuxt, identity: UploadIdentity): void {
  nuxt.options.sourcemap.server = false
  const file =
    process.env.SENTRY_DEFERRED_UPLOAD_FILE?.trim() && resolve(process.env.SENTRY_DEFERRED_UPLOAD_FILE.trim())
  const logger = useLogger('nuxt-stack')
  const asked = process.env.SENTRY_UPLOAD_TARGETS?.trim()
  if (asked && !(file && process.env.SENTRY_AUTH_TOKEN)) {
    logger.warn(
      'SENTRY_UPLOAD_TARGETS не используется: нужны ещё SENTRY_AUTH_TOKEN и SENTRY_DEFERRED_UPLOAD_FILE, вторым адресам карты шлёт только отдельный процесс',
    )
  }
  if (!process.env.SENTRY_AUTH_TOKEN) return

  /* No link to the map in the chunk itself. Nuxt uses `vite.build.sourcemap` in preference to `sourcemap.client`. */
  nuxt.options.sourcemap.client = 'hidden'
  nuxt.options.vite.build = { ...nuxt.options.vite.build, sourcemap: 'hidden' }
  /* The Sentry CLI inside the plugin sends its own telemetry, and the plugin option doesn't turn it off. */
  process.env.SENTRY_CLI_NO_TELEMETRY ??= '1'

  const browserPlugins = sentryVitePlugin(pluginOptions(identity, { deferred: Boolean(file), server: false }))
  /* Not in the pages for the server: Nitro builds them once more, and a chunk must carry one id, its own. */
  for (const { api } of browserPlugins) api?.skipEnvironment(({ name }) => name !== 'client')
  const plugins = [...(nuxt.options.vite.plugins ?? []), browserPlugins]
  nuxt.options.vite.plugins = plugins
  const serverDir = join(nuxt.options.buildDir, 'dist/server-maps')
  addServerMaps(nuxt, pluginOptions(identity, { deferred: Boolean(file), server: true }), file ? serverDir : undefined)
  if (!file) {
    /* Nuxt puts a comment line into some chunks at the very end. Sentry has to take the maps after that, or they are one line off. */
    nuxt.hook('vite:extendConfig', ({ plugins: all = [] }) => {
      const at = all.indexOf(browserPlugins)
      if (at !== -1) all.push(...all.splice(at, 1))
    })
    return
  }

  mkdirSync(dirname(file), { recursive: true })
  /* Files of the previous build: whoever is waiting would take its exit code for the current one. */
  for (const suffix of ['.exit', '.pid']) rmSync(`${file}${suffix}`, { force: true })
  rmSync(serverDir, { recursive: true, force: true })

  const { org, project, release } = identity
  const url = process.env.SENTRY_URL?.trim()
  const targets = asked ? parseTargets(asked, (text) => logger.warn(text)) : []
  let finish: (() => void) | undefined
  nuxt.hook('nitro:init', ({ hooks }) => {
    hooks.hook('compiled', () => finish?.())
  })
  plugins.push({
    name: 'nuxt-stack:sentry-upload',
    apply: 'build',
    applyToEnvironment: ({ name }) => name === 'client',
    writeBundle: {
      order: 'post',
      handler({ dir }) {
        if (dir === undefined) return
        finish = startUpload(file, {
          version: 1,
          org,
          project,
          ...(release && { release: releaseOptions(release) }),
          ...(url && { url }),
          dirs: [resolve(dir)],
          serverDir,
          ...(targets.length > 0 && { targets }),
        })
      },
    },
  })
  /* The uploader needs the maps on disk, and Nitro copies them along with the chunks. The hook runs right after
     the copying, before the server's list of public files is built. Compressed copies of a map lie next to it. */
  nuxt.hook('nitro:build:public-assets', async ({ options: { output } }) => {
    const files = await readdir(output.publicDir, { recursive: true })
    const maps = files.filter((name) => /\.map(?:\.(?:gz|br|zst))?$/u.test(name))
    await Promise.all(maps.map(async (name) => rm(join(output.publicDir, name))))
  })
}
