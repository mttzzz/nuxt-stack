import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { useLogger } from '@nuxt/kit'
import { type SentryVitePluginOptions, sentryVitePlugin } from '@sentry/vite-plugin'
import type { Nuxt } from 'nuxt/schema'

/* КАРТЫ ИСХОДНИКОВ браузера в Sentry; ни в образ, ни на CDN они не попадают. Нужен `SENTRY_AUTH_TOKEN`, без него карт нет.

   Обычно их грузит плагин Sentry внутри сборки, и сборка ждёт Sentry. С `SENTRY_DEFERRED_UPLOAD_FILE` сборка в Sentry не ходит: когда
   браузерная часть записана, отдельный процесс (upload.ts) грузит карты параллельно с остальной сборкой.

   Файлы рядом с путём из переменной — контракт с процессом выкатки, который ждёт конца загрузки:
     <путь>        манифест; токена в нём нет, он остаётся в окружении
     <путь>.log    вывод загрузчика
     <путь>.pid    PID оболочки, она же — лидер группы процессов
     <путь>.exit   код выхода: 0 — загружено
   Сбой загрузки не роняет ни сборку, ни выкатку. */

export interface UploadIdentity {
  org: string
  project: string
  release: string | undefined
}

export interface UploadManifest {
  version: 1
  org: string
  project: string
  release?: { name: string; setCommits: { auto: true; ignoreMissing: true }; deploy: { env: string } }
  /** `SENTRY_URL` сборки: свой сервер Sentry. */
  url?: string
  /** Каталоги браузерной сборки. */
  dirs: string[]
}

function releaseOptions(name: string): NonNullable<UploadManifest['release']> {
  return { name, setCommits: { auto: true, ignoreMissing: true }, deploy: { env: 'production' } }
}

/** Плагин Sentry. В отложенном режиме он только вписывает в чанки debug-id: по нему Sentry находит карту.
 *  Номер выпуска в чанки не вписывает никогда (`inject`): он менял бы их имена на каждой выкатке, а `Sentry.init` получает его и так. */
export function uploadPluginOptions(
  { org, project, release }: UploadIdentity,
  { deferred }: { deferred: boolean },
): SentryVitePluginOptions {
  return {
    org,
    project,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    silent: true,
    telemetry: false,
    ...(deferred
      ? {
          sourcemaps: { upload: false, delete: false },
          release: { name: release, inject: false, create: false, finalize: false, setCommits: false, deploy: false },
        }
      : { sourcemaps: { delete: true }, release: { inject: false, ...(release && releaseOptions(release)) } }),
  }
}

/* `$0` — bun, `$1` — загрузчик, `$2` — манифест. */
const WRAPPER = '"$0" "$1" "$2"; echo $? > "$2.exit"'

function startUpload(file: string, manifest: UploadManifest): void {
  const logger = useLogger('nuxt-stack')
  const log = openSync(`${file}.log`, 'a')
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  /* Своя сессия и вывод в файл: сборка заканчивается раньше, а шаг CI ждёт, пока её трубу держит хоть один процесс. Загрузчик — TypeScript
     из node_modules, его исполняет только Bun. */
  const child = spawn(
    '/bin/sh',
    [
      '-c',
      WRAPPER,
      process.versions.bun ? process.execPath : 'bun',
      fileURLToPath(new URL('upload.ts', import.meta.url)),
      file,
    ],
    { detached: true, stdio: ['ignore', log, log] },
  )
  closeSync(log)
  child.once('error', (error) => {
    writeFileSync(`${file}.exit`, '1\n')
    logger.warn(`Карты исходников в Sentry не загружены: ${error.message}`)
  })
  child.unref()
  if (child.pid === undefined) return
  writeFileSync(`${file}.pid`, `${String(child.pid)}\n`)
  logger.info(`Карты исходников грузятся в Sentry отдельным процессом ${String(child.pid)}, журнал ${file}.log`)
}

export function setupSourcemaps(nuxt: Nuxt, identity: UploadIdentity): void {
  /* Карты сервера никто не читает, а в образе это десятки мегабайт. */
  nuxt.options.sourcemap.server = false
  if (!process.env.SENTRY_AUTH_TOKEN) return

  /* Без ссылки на карту в самом чанке. `vite.build.sourcemap` Nuxt берёт раньше `sourcemap.client`. */
  nuxt.options.sourcemap.client = 'hidden'
  nuxt.options.vite.build = { ...nuxt.options.vite.build, sourcemap: 'hidden' }
  /* CLI Sentry внутри плагина шлёт свою телеметрию, и опция плагина её не выключает. */
  process.env.SENTRY_CLI_NO_TELEMETRY ??= '1'

  const file =
    process.env.SENTRY_DEFERRED_UPLOAD_FILE?.trim() && resolve(process.env.SENTRY_DEFERRED_UPLOAD_FILE.trim())
  nuxt.options.vite.plugins = [
    ...(nuxt.options.vite.plugins ?? []),
    sentryVitePlugin(uploadPluginOptions(identity, { deferred: Boolean(file) })),
  ]
  if (!file) return

  mkdirSync(dirname(file), { recursive: true })
  /* Файлы прошлой сборки: ждущий принял бы её код выхода за нынешний. */
  for (const suffix of ['.exit', '.pid']) rmSync(`${file}${suffix}`, { force: true })

  const { org, project, release } = identity
  const url = process.env.SENTRY_URL?.trim()
  nuxt.options.vite.plugins.push({
    name: 'nuxt-stack:sentry-upload',
    apply: 'build',
    applyToEnvironment: ({ name }) => name === 'client',
    writeBundle: {
      order: 'post',
      handler({ dir }) {
        if (dir === undefined) return
        startUpload(file, {
          version: 1,
          org,
          project,
          ...(release && { release: releaseOptions(release) }),
          ...(url && { url }),
          dirs: [resolve(dir)],
        })
      },
    },
  })
  /* Загрузчику карты нужны на диске, и Nitro копирует их вместе с чанками. Хук идёт сразу за копированием, раньше списка публичных файлов
     сервера. Рядом с картой лежат её сжатые копии. */
  nuxt.hook('nitro:build:public-assets', async ({ options: { output } }) => {
    const files = await readdir(output.publicDir, { recursive: true })
    const maps = files.filter((name) => /\.map(?:\.(?:gz|br|zst))?$/u.test(name))
    await Promise.all(maps.map(async (name) => rm(join(output.publicDir, name))))
  })
}
