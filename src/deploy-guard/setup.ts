import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { addNitroPlugin, addPlugin, addRendererPlugin, addTemplate, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { addInlineScript } from '../inline-scripts/setup.ts'
import { buildDeadLoadScript } from './inline/dead-load.ts'
import { buildImportmapCheckScript } from './inline/importmap-check.ts'
import { buildLoadWatchdogScript } from './inline/load-watchdog.ts'
import { buildLoadingScreen } from './inline/loading-screen.ts'
import { assertBucketAddress, CHUNK_PATHS, setupOldChunks } from './old-chunks.ts'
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
  const { immutablePrefixes = [], oldChunksFrom = '', theme } = options

  if (oldChunksFrom !== '') assertBucketAddress(oldChunksFrom)
  nuxt.options.runtimeConfig.deployGuard = {
    immutablePrefixes: [...CHUNK_PATHS, ...immutablePrefixes],
    oldChunksFrom,
  }
  addNitroPlugin({ nitro3: resolver.resolve('./runtime/server/headers.ts') })
  addRendererPlugin(resolver.resolve('./runtime/server/origin-retry.ts'))
  setupLoadingScreen(theme, nuxt)

  /* В dev чанки падают при каждой пересборке Vite, перезагрузки и экраны там только мешают. */
  if (nuxt.options.dev) {
    return
  }
  setupOldChunks(nuxt)

  /* Перезагрузка упавшего перехода — наша: у Nuxt 4.7.1 она отменяет навигацию, которую человек уже начал (nuxt/nuxt#37510), и не знает
     второго пути мимо CDN. `manual` оставляет хук `app:chunkError`. */
  nuxt.options.experimental.emitRouteChunkError = 'manual'
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  addPlugin({ src: resolver.resolve('./runtime/first-screen.client.ts'), mode: 'client' })
  if (hasNuxtModule('@nuxt/ui', nuxt)) {
    addPlugin({ src: resolver.resolve('./runtime/unreachable.client.ts'), mode: 'client' })
  }

  const { loadTimeoutMs = DEFAULT_LOAD_TIMEOUT_MS } = options
  const { buildAssetsDir } = nuxt.options.app
  addInlineScript(
    { name: 'deploy-guard-dead-load', code: buildDeadLoadScript({ theme, buildAssetsDir }), position: 'head' },
    nuxt,
  )
  if (loadTimeoutMs > 0) {
    addInlineScript(
      { name: 'deploy-guard-load-watchdog', code: buildLoadWatchdogScript(loadTimeoutMs), position: 'head' },
      nuxt,
    )
  }
  addInlineScript(
    { name: 'deploy-guard-importmap-check', code: buildImportmapCheckScript(theme), position: 'bodyClose' },
    nuxt,
  )
}

declare module 'nuxt/schema' {
  interface RuntimeConfig {
    deployGuard: { immutablePrefixes: string[]; oldChunksFrom: string }
  }
}
