import { mkdtemp, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

import type * as BuildPlugins from '@sentry/bundler-plugins/core'
import type { Glob } from 'bun'

import type { UploadManifest, UploadTarget } from './sourcemaps.ts'

/* Source map uploader, a separate process: `bun upload.ts <manifest>`, `SENTRY_AUTH_TOKEN` in the
   environment. Does the same as the Sentry plugin inside the build, and with the same code: the release,
   then the chunks with maps. Exit code 0: the maps are uploaded.

   For each of the manifest's `targets` it starts itself once more, `bun upload.ts <manifest> <number>`: Sentry's code
   keeps the address, the token and the releases it has told of in its process, and a silent store can only be killed. */

function print(text: string): void {
  process.stdout.write(`[nuxt-stack sentry] ${text}\n`)
}

const nameOf = ({ url, org }: UploadTarget): string => `${new URL(url).host}/${org}`

async function upload(manifest: UploadManifest, target?: UploadTarget): Promise<boolean> {
  const { project, release, dirs } = manifest
  const { org, url } = target ?? manifest
  /* The package is a dependency of `@sentry/vite-plugin`, not ours: with an isolated node_modules layout it is visible only from there. */
  const plugin = Bun.resolveSync('@sentry/vite-plugin', import.meta.dir)
  const core: typeof BuildPlugins = await import(Bun.resolveSync('@sentry/bundler-plugins/core', dirname(plugin)))
  /* A shallow clone makes finding the release commits impossible, but the maps don't depend on them. */
  const setCommits = { ...release?.setCommits, auto: true as const, shouldNotThrowOnFailure: true }

  let failed = false
  const manager = core.createSentryBuildPluginManager(
    {
      org,
      project,
      url,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      telemetry: false,
      release: release && { ...release, setCommits },
      errorHandler: (error) => {
        failed = true
        print(`${target ? `${nameOf(target)}: ` : ''}ошибка: ${error.message}`)
      },
    },
    { buildTool: 'vite', loggerPrefix: '[nuxt-stack sentry]' },
  )
  await manager.createRelease()
  /* Not every store keeps releases as Sentry does, and a map is found by its debug id. */
  if (target) failed = false
  const chunks: Glob = new Bun.Glob('**/*.{js,mjs,cjs}{,.map}')
  const files = dirs.flatMap((cwd) => Array.from(chunks.scanSync({ cwd, absolute: true })))
  const { uploaded, uploadedSourceMapPaths } = await manager.uploadSourcemaps(files)
  print(
    `${target ? nameOf(target) : org}/${project}, релиз ${release?.name ?? '—'}: файлов ${files.length}, карт загружено ${uploadedSourceMapPaths.length}`,
  )
  return uploaded && !failed
}

/** The same maps for one more store. Whatever happens there is only told in the log. */
async function uploadBeside(manifestPath: string, target: UploadTarget, index: number): Promise<void> {
  const token = process.env[target.tokenFrom]?.trim()
  if (!token) {
    print(`${nameOf(target)}: карты НЕ загружены, переменная ${target.tokenFrom} пуста`)
    return
  }
  /* What a killed process leaves behind goes with its directory. */
  const TMPDIR = await mkdtemp(`${manifestPath}.`)
  const child = Bun.spawn([process.execPath, import.meta.path, manifestPath, String(index)], {
    env: { ...process.env, SENTRY_AUTH_TOKEN: token, SENTRY_URL: target.url, TMPDIR },
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout: target.timeoutMs,
    killSignal: 'SIGKILL',
  })
  const code = await child.exited
  await rm(TMPDIR, { recursive: true, force: true })
  if (code === 0) return
  const reason = child.signalCode === null ? 'причина выше' : `нет ответа за ${String(target.timeoutMs / 1000)} с`
  print(`${nameOf(target)}: карты НЕ загружены, ${reason}`)
}

const [manifestPath, index] = process.argv.slice(2)
if (manifestPath === undefined) throw new Error('использование: bun upload.ts <манифест>')
const manifest: UploadManifest = await Bun.file(manifestPath).json()
const { targets = [] } = manifest
const beside = index === undefined ? targets.map((target, at) => uploadBeside(manifestPath, target, at)) : []
const isUploaded = await upload(manifest, targets[Number(index)]).catch((error: unknown) => {
  print(`ошибка: ${String(error)}`)
  return false
})
await Promise.all(beside)
/* Calls exit itself: the Sentry CLI connections keep the process alive. */
process.exit(isUploaded ? 0 : 1)
