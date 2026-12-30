import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type * as BuildPlugins from '@sentry/bundler-plugins/core'
import type { Glob } from 'bun'

import { debugIdOf } from '../debug-id.ts'
import type { UploadManifest, UploadTarget } from './sourcemaps.ts'

/* Source map uploader, a separate process: `bun upload.ts <manifest>`, `SENTRY_AUTH_TOKEN` in the
   environment. Does with Sentry's own code what its plugin would do inside the build: the release,
   then the chunks with maps. Exit code 0: the maps are uploaded.

   It starts while the server is still being built. The end of its input says that the build is over with the server,
   and only then `serverDir` is read.

   For each of the manifest's `targets` it starts itself once more, `bun upload.ts <manifest> <number>`: Sentry's code
   keeps the address, the token and the releases it has told of in its process, and a silent store can only be killed. */

function print(text: string): void {
  process.stdout.write(`[nuxt-stack sentry] ${text}\n`)
}

const nameOf = ({ url, org }: UploadTarget): string => `${new URL(url).host}/${org}`

const chunksIn = (dirs: string[]): string[] => {
  const chunks: Glob = new Bun.Glob('**/*.{js,mjs,cjs}{,.map}')
  return dirs.flatMap((cwd) => (existsSync(cwd) ? Array.from(chunks.scanSync({ cwd, absolute: true })) : []))
}

/* The files of the browser carry no id, so only the copies for a store get it. At the end, as a comment: not a line moves. The second form is the
   one the Sentry CLI looks for; where it finds none, it puts a line of its own at the beginning, and the map would be one line off. */
async function markedCopies(dirs: string[], to: string): Promise<string[]> {
  const chunks = chunksIn(dirs).filter((file) => !file.endsWith('.map') && existsSync(`${file}.map`))
  const copies = await Promise.all(
    chunks.map(async (file) => {
      const [copy, id] = [join(to, basename(file)), debugIdOf(file)]
      const code = await Bun.file(file).text()
      await Bun.write(copy, `${code}\n/* sentry-dbid-${id} _sentryDebugIds[n]="${id}" */`)
      await copyFile(`${file}.map`, `${copy}.map`)
      return [copy, `${copy}.map`]
    }),
  )
  return copies.flat()
}

async function upload(
  manifest: UploadManifest,
  serverReady: Promise<unknown>,
  target?: UploadTarget,
): Promise<boolean> {
  const { project, release, dirs, serverDir } = manifest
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
  const send = async (part: string, files: string[]): Promise<boolean> => {
    const { uploaded, uploadedSourceMapPaths } = await manager.uploadSourcemaps(files)
    print(
      `${target ? nameOf(target) : org}/${project}, релиз ${release?.name ?? '—'}, ${part}: файлов ${files.length}, карт загружено ${uploadedSourceMapPaths.length}`,
    )
    return uploaded && !failed
  }
  /* A site without scripts (`features.noScripts`) has nothing to send. A directory that is gone is another matter: its scripts are not known. */
  const hasScripts = !dirs.every(existsSync) || chunksIn(dirs).some((file) => !file.endsWith('.map'))
  let isBrowserSent = true
  if (hasScripts) {
    const copies = await mkdtemp(join(tmpdir(), 'nuxt-stack-maps-'))
    try {
      isBrowserSent = await send('браузер', await markedCopies(dirs, copies))
    } finally {
      await rm(copies, { recursive: true, force: true })
    }
  }
  await serverReady
  const server = serverDir === undefined ? [] : chunksIn([serverDir])
  return (server.length === 0 ? hasScripts : await send('сервер', server)) && isBrowserSent
}

/** The same maps for one more store. Whatever happens there is only told in the log. */
async function uploadBeside(manifestPath: string, target: UploadTarget, index: number): Promise<void> {
  const token = process.env[target.tokenFrom]?.trim()
  if (!token) {
    print(`${nameOf(target)}: карты НЕ загружены, переменная ${target.tokenFrom} пуста`)
    return
  }
  /* What a killed process leaves behind goes with its directory. */
  const TMPDIR = await mkdtemp(join(tmpdir(), 'nuxt-stack-store-'))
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
/* The others go once everything is there: their bound must not count the build. */
const serverReady = manifest.serverDir !== undefined && index === undefined ? Bun.stdin.text() : Promise.resolve()
const beside =
  index === undefined
    ? targets.map(async (target, at) => {
        await serverReady
        await uploadBeside(manifestPath, target, at)
      })
    : []
const isUploaded = await upload(manifest, serverReady, targets[Number(index)]).catch((error: unknown) => {
  print(`ошибка: ${String(error)}`)
  return false
})
await Promise.all(beside)
/* Calls exit itself: the Sentry CLI connections keep the process alive. */
process.exit(isUploaded ? 0 : 1)
