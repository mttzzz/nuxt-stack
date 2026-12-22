import { dirname } from 'node:path'

import type * as BuildPlugins from '@sentry/bundler-plugins/core'
import type { Glob } from 'bun'

import type { UploadManifest } from './sourcemaps.ts'

/* Загрузчик карт исходников, отдельный процесс: `bun upload.ts <манифест>`, `SENTRY_AUTH_TOKEN` — в окружении. Делает то же, что плагин
   Sentry внутри сборки, и тем же кодом: релиз, затем чанки с картами. Код выхода 0 — карты загружены. */

function print(text: string): void {
  process.stdout.write(`[nuxt-stack sentry] ${text}\n`)
}

async function upload(manifestPath: string): Promise<boolean> {
  const { org, project, url, release, dirs }: UploadManifest = await Bun.file(manifestPath).json()
  /* Пакет — зависимость `@sentry/vite-plugin`, а не наша: при изолированной раскладке node_modules виден он только оттуда. */
  const plugin = Bun.resolveSync('@sentry/vite-plugin', import.meta.dir)
  const core: typeof BuildPlugins = await import(Bun.resolveSync('@sentry/bundler-plugins/core', dirname(plugin)))
  /* Неглубокий клон не даёт найти коммиты релиза, но карты от них не зависят. */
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
/* Выходит сам: соединения CLI Sentry держат процесс живым. */
process.exit((await upload(manifestPath)) ? 0 : 1)
