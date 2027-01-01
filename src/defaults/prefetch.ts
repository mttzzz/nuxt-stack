import type { Nuxt } from 'nuxt/schema'

/** Nuxt has every browser fetch in advance what the app may import later. Not `source` (the end of its path): only some of them ever need it. */
export function skipPrefetch(source: string, nuxt: Nuxt): void {
  nuxt.hook('build:manifest', (manifest) => {
    for (const file of Object.values(manifest)) if (file.src?.endsWith(source)) file.prefetch = false
  })
}
