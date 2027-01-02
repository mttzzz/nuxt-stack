import { addNitroPlugin, addPlugin, addTemplate, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

export interface VersionOptions {
  /** `false`: the package says nothing of a new build by itself, and without `useNewVersion({ notify })` nobody does. */
  notice?: false
}

/** Own polling for a new build instead of Nuxt's polling, a full load on the next navigation, the notice and `useNewVersion`. */
export function setupVersion(nuxt: Nuxt, { notice }: VersionOptions = {}): void {
  const { experimental } = nuxt.options
  if (!nuxt.options.dev && !experimental.appManifest) {
    throw new Error(
      '[nuxt-stack] опросу новой сборки нужен `experimental.appManifest`: включите его или задайте `stack.version: false`',
    )
  }
  const resolver = createResolver(import.meta.url)
  /* Where a project has turned off Nuxt polling, only `canReload` will enable reload on navigation: otherwise the package
     update itself would wipe drafts kept in the tab's memory. */
  const navigationReload = experimental.checkOutdatedBuildInterval !== false
  /* Nuxt polling dies on the first network failure and does not cross-check pods. */
  experimental.checkOutdatedBuildInterval = false

  addNitroPlugin({ nitro3: resolver.resolve('./runtime/server/build-header.ts') })
  /* There are no builds in dev. */
  if (nuxt.options.dev) return

  const hasNotice = notice !== false && hasNuxtModule('@nuxt/ui', nuxt)
  const { dst } = addTemplate({
    filename: 'nuxt-stack/version-config.mjs',
    write: true,
    /* Nuxt's own `chunk-reload` plugin (present without the guard) would reload on this hook on any navigation, bypassing
       `canReload`. We read the setting here: by this time all modules have run. */
    getContents: () =>
      `export const navigationReload = ${String(navigationReload)}\nexport const emitManifestUpdate = ${String(!String(experimental.emitRouteChunkError).startsWith('automatic'))}\nexport const hasNotice = ${String(hasNotice)}\n`,
  })
  nuxt.options.alias['#nuxt-stack/version/config'] = dst
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  if (!hasNotice) return
  addPlugin({ src: resolver.resolve('./runtime/notice.client.ts'), mode: 'client' })
  nuxt.options.css.push(resolver.resolve('./runtime/notice.css'))
}
