import { dirname } from 'node:path'

import type * as BuildPlugins from '@sentry/bundler-plugins/core'
import type { Glob } from 'bun'

import type { UploadManifest } from './sourcemaps.ts'

/* Source map uploader, a separate process: `bun upload.ts <manifest>`, `SENTRY_AUTH_TOKEN` in the
   environment. Does the same as the Sentry plugin inside the build, and with the same code: the release,
   then the chunks with maps. Exit code 0: the maps are uploaded. */

function print(text: string): void {
  process.stdout.write(`[nuxt-stack sentry] ${text}\n`)
}

async function upload(manifestPath: string): Promise<boolean> {
  const { org, project, url, release, dirs }: UploadManifest = await Bun.file(manifestPath).json()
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
        print(`ошибка: ${error.message}`)
      },
    },
    { buildTool: 'vite', loggerPrefix: '[nuxt-stack sentry]' },
  )
  await manager.createRelease()
  const chunks: Glob = new Bun.Glob('**/*.{js,mjs,cjs}{,.map}')
  const files = dirs.flatMap((cwd) => Array.from(chunks.scanSync({ cwd, absolute: true })))
  const { uploaded, uploadedSourceMapPaths } = await manager.uploadSourcemaps(files)
  print(
    `${org}/${project}, релиз ${release?.name ?? '—'}: файлов ${files.length}, карт загружено ${uploadedSourceMapPaths.length}`,
  )
  return uploaded && !failed
}

const [manifestPath] = process.argv.slice(2)
if (manifestPath === undefined) throw new Error('использование: bun upload.ts <манифест>')
/* Calls exit itself: the Sentry CLI connections keep the process alive. */
process.exit((await upload(manifestPath)) ? 0 : 1)
