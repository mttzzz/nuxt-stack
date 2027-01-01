import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { addNitroPlugin, addPlugin, addRendererPlugin, addTemplate, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { addInlineScript } from '../inline-scripts/setup.ts'
import { languagesOf } from '../words/languages.ts'
import { buildDeadLoadScript } from './inline/dead-load.ts'
import { buildImportmapCheckScript } from './inline/importmap-check.ts'
import { buildLateStylesScript } from './inline/late-styles.ts'
import { buildLoadWatchdogScript } from './inline/load-watchdog.ts'
import { buildLoadingScreen } from './inline/loading-screen.ts'
import { screenWords } from './inline/words.ts'
import { assertBucketAddress, CHUNK_PATHS, setupOldChunks } from './old-chunks.ts'
import { keepPublicFilesAtHome } from './public-files.ts'
import type { DeployGuardOptions } from './types.ts'

const DEFAULT_LOAD_TIMEOUT_MS = 45_000

/* The project's own template takes precedence: both the file and `spaLoadingTemplate`, including `false`,
   an empty page. We look for the file where Nuxt does. Answers whether the screen is ours. */
function setupLoadingScreen(theme: DeployGuardOptions['theme'], nuxt: Nuxt): boolean {
  const { options } = nuxt
  if (options.spaLoadingTemplate !== null) return false
  // oxlint-disable-next-line no-underscore-dangle -- Nuxt has no other list of layers
  const own = options._layers.map(({ config }) =>
    resolve(config.srcDir, config.dir?.app ?? 'app', 'spa-loading-template.html'),
  )
  if (own.some((path) => existsSync(path))) return false
  const { dst } = addTemplate({
    filename: 'nuxt-stack/loading-screen.html',
    write: true,
    getContents: () => buildLoadingScreen(theme, screenWords('start', languagesOf(nuxt))),
  })
  options.spaLoadingTemplate = dst
  /* The project added its own template while `nuxt dev` is running: Nuxt already points at our file, so a restart is needed. */
  options.watch.push(...own)
  return true
}

/* A tab survives a rollout and a CDN failure. Server: cache headers, `x-app-build-id`, assets from its own
   origin for the auto-retry. Browser: inline scripts before mount, the plugin after. */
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
  const isOurScreen = setupLoadingScreen(theme, nuxt)

  /* In dev, chunks fail on every Vite rebuild; reloads and screens would only get in the way there. */
  if (nuxt.options.dev) {
    return
  }
  setupOldChunks(nuxt)
  keepPublicFilesAtHome()

  /* Reloading a failed navigation is our job: Nuxt 4.7.1 cancels a navigation the user has already started
     (nuxt/nuxt#37510), and knows no second route that bypasses the CDN. `manual` keeps the `app:chunkError`
     hook. */
  nuxt.options.experimental.emitRouteChunkError = 'manual'
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  addPlugin({ src: resolver.resolve('./runtime/first-screen.client.ts'), mode: 'client' })
  if (hasNuxtModule('@nuxt/ui', nuxt)) {
    addPlugin({ src: resolver.resolve('./runtime/unreachable.client.ts'), mode: 'client' })
  }

  const { loadTimeoutMs = DEFAULT_LOAD_TIMEOUT_MS } = options
  const { buildAssetsDir } = nuxt.options.app
  addInlineScript(
    {
      name: 'deploy-guard-dead-load',
      get code() {
        return buildDeadLoadScript({ theme, buildAssetsDir, words: screenWords('deadLoad', languagesOf(nuxt)) })
      },
      position: 'head',
    },
    nuxt,
  )
  if (isOurScreen) {
    addInlineScript({ name: 'deploy-guard-late-styles', code: buildLateStylesScript(), position: 'head' }, nuxt)
  }
  if (loadTimeoutMs > 0) {
    addInlineScript(
      { name: 'deploy-guard-load-watchdog', code: buildLoadWatchdogScript(loadTimeoutMs), position: 'head' },
      nuxt,
    )
  }
  addInlineScript(
    {
      name: 'deploy-guard-importmap-check',
      get code() {
        return buildImportmapCheckScript(theme, screenWords('oldBrowser', languagesOf(nuxt)))
      },
      position: 'bodyClose',
    },
    nuxt,
  )
}

declare module 'nuxt/schema' {
  interface RuntimeConfig {
    deployGuard: { immutablePrefixes: string[]; oldChunksFrom: string }
  }
}
