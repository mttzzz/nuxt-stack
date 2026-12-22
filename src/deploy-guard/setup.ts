import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { addNitroPlugin, addPlugin, addRendererPlugin, addTemplate, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { buildDeadLoadScript } from './inline/dead-load.ts'
import { buildImportmapCheckScript } from './inline/importmap-check.ts'
import { buildLoadWatchdogScript } from './inline/load-watchdog.ts'
import { buildLoadingScreen } from './inline/loading-screen.ts'
import { CHUNK_PATHS, setupOldChunks } from './old-chunks.ts'
import type { DeployGuardOptions } from './types.ts'

const DEFAULT_LOAD_TIMEOUT_MS = 45_000

/* Свой шаблон проекта главнее: и файл, и `spaLoadingTemplate`, в том числе `false` — пустая страница. Файл ищем там же, где Nuxt. */
function setupLoadingScreen(theme: DeployGuardOptions['theme'], nuxt: Nuxt): void {
  const { options } = nuxt
  if (options.spaLoadingTemplate !== null) return
  // oxlint-disable-next-line no-underscore-dangle -- другого списка слоёв у Nuxt нет
  const own = options._layers.map(({ config }) =>
    resolve(config.srcDir, config.dir?.app ?? 'app', 'spa-loading-template.html'),
  )
  if (own.some((path) => existsSync(path))) return
  const { dst } = addTemplate({
    filename: 'nuxt-stack/loading-screen.html',
    write: true,
    getContents: () => buildLoadingScreen(theme),
  })
  options.spaLoadingTemplate = dst
  /* Проект завёл свой при работающем `nuxt dev`: Nuxt смотрит уже на наш файл, поэтому нужен перезапуск. */
  options.watch.push(...own)
}

/* Вкладка переживает выкатку и сбой CDN. Сервер: заголовки кеша, `x-app-build-id`, ассеты со своего origin для автоповтора. Браузер:
   inline-скрипты до монтирования, плагин после. */
export function setupDeployGuard(options: DeployGuardOptions, nuxt: Nuxt): void {
  const resolver = createResolver(import.meta.url)
  const { immutablePrefixes = ['/_nuxt/'], oldChunksFrom = '', theme } = options

  nuxt.options.runtimeConfig.deployGuard = {
    immutablePrefixes: oldChunksFrom === '' ? immutablePrefixes : [...CHUNK_PATHS, ...immutablePrefixes],
    oldChunksFrom,
  }
  addNitroPlugin({ nitro3: resolver.resolve('./runtime/server/headers.ts') })
  addRendererPlugin(resolver.resolve('./runtime/server/origin-retry.ts'))
  if (oldChunksFrom !== '') setupOldChunks(oldChunksFrom, nuxt)
  setupLoadingScreen(theme, nuxt)

  /* В dev чанки падают при каждой пересборке Vite, перезагрузки и экраны там только мешают. */
  if (nuxt.options.dev) {
    return
  }

  /* Перезагрузка упавшего перехода — наша: у Nuxt 4.7.1 она отменяет навигацию, которую человек уже начал (nuxt/nuxt#37510), и не знает
     второго пути мимо CDN. `manual` оставляет хук `app:chunkError`. */
  nuxt.options.experimental.emitRouteChunkError = 'manual'
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })

  const { loadTimeoutMs = DEFAULT_LOAD_TIMEOUT_MS } = options
  const { buildAssetsDir } = nuxt.options.app
  nuxt.options.app.head.script ??= []
  /* Числовой `tagPriority` ставит скрипты раньше entry (и сразу после import map Nuxt) в любой версии unhead: слушатели обязаны стоять до
     того, как entry начнёт грузиться. `key` — защита от повторной регистрации. */
  nuxt.options.app.head.script.push({
    key: 'deploy-guard-dead-load',
    innerHTML: buildDeadLoadScript({ theme, buildAssetsDir }),
    tagPosition: 'head',
    tagPriority: -1,
  })
  if (loadTimeoutMs > 0) {
    nuxt.options.app.head.script.push({
      key: 'deploy-guard-load-watchdog',
      innerHTML: buildLoadWatchdogScript(loadTimeoutMs),
      tagPosition: 'head',
      tagPriority: -1,
    })
  }
  nuxt.options.app.head.script.push({
    key: 'deploy-guard-importmap-check',
    innerHTML: buildImportmapCheckScript(theme),
    tagPosition: 'bodyClose',
  })
}

declare module 'nuxt/schema' {
  interface RuntimeConfig {
    deployGuard: { immutablePrefixes: string[]; oldChunksFrom: string }
  }
}
