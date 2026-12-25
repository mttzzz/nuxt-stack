/* FACTORY SETTINGS. Only what the project has not set is applied; arrays are extended, not replaced. */

import type { ModuleDependencies, Nuxt } from 'nuxt/schema'

import { setupChunkNames } from './chunk-names.ts'

/* The file set of the `@nuxt/icon` scanner itself plus `.ts`: it does not see an icon name given as a string in a menu or table config, and
   the browser fetches it over the network only after the first frame. */
export const FACTORY_ICON_SCAN = { globInclude: ['**/*.{vue,jsx,tsx,md,mdc,mdx,yml,yaml,ts}'] }

export function setupDefaults(nuxt: Nuxt): void {
  const { nitro, experimental } = nuxt.options
  /* The project's own value is visible only in the layers: the options themselves already hold the Nuxt default. */
  // oxlint-disable-next-line no-underscore-dangle -- Nuxt has no other list of layers
  const own = nuxt.options._layers.map(({ config }) => config.experimental)
  /* With a single layout Nuxt merges everything that layout imports into one file,
     and a page without a layout downloads the menu for the sake of small shared code. */
  if (own.every((layer) => layer?.layoutChunk === undefined)) experimental.layoutChunk = false
  setupChunkNames(nuxt)
  /* Not `preset`: it would override `NITRO_PRESET`, `--preset` and `nitro.config.ts`. */
  nitro.defaultPreset ??= 'bun'
  /* Only the auto-import of names is turned off: `server/utils` stays in `#imports`. */
  if (nitro.imports !== false) nitro.imports = { autoImport: false, ...nitro.imports }
  /* Nitro treats the project's own `server/modules` directory as its modules and executes every file at build time. */
  nitro.ignore = [...new Set([...(nitro.ignore ?? []), 'modules/**'])]
  /* `bun` comes from the runtime, not npm. Under Bun Nitro knows this, but a Node build complains
     about every import of it. */
  nitro.builtinModules = [...new Set([...(nitro.builtinModules ?? []), 'bun'])]
  nitro.compressPublicAssets ??= { brotli: true, gzip: true }
  /* On production Vue renders a misspelled name or a removed component as an empty tag and stays silent.
     Props and events are not included: checking them complains about correct code: wrappers with `$attrs`
     and a generic component under `Lazy`. */
  nuxt.hook('prepare:types', ({ tsConfig }) => {
    tsConfig.vueCompilerOptions = {
      checkUnknownComponents: true,
      checkUnknownDirectives: true,
      ...tsConfig.vueCompilerOptions,
    }
  })
}

/**
 * The package's `moduleDependencies`: `@nuxt/icon` reads its options once, when it is installed, and a module
 * placed earlier in `modules` has already run its `setup`. We don't touch the project's own
 * `clientBundle.scan` at all: the arrays from it and from here would be concatenated.
 */
export function defaultsDependencies(nuxt: Nuxt): ModuleDependencies {
  const icon: unknown = Reflect.get(nuxt.options, 'icon')
  const bundle: unknown = typeof icon === 'object' && icon !== null ? Reflect.get(icon, 'clientBundle') : undefined
  if (typeof bundle === 'object' && bundle !== null && Reflect.get(bundle, 'scan') !== undefined) return {}
  return { '@nuxt/icon': { optional: true, defaults: { clientBundle: { scan: FACTORY_ICON_SCAN } } } }
}
