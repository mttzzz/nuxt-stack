import { addServerHandler, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { ASSETS_PREFIXES } from '../storage/assets/plan.ts'

/** Paths under which the build files are located. */
export const CHUNK_PATHS = ASSETS_PREFIXES.map((prefix) => `/${prefix}`)

const MANIFEST = '/_nuxt/builds/latest.json'

export function assertBucketAddress(address: string): void {
  const url = URL.parse(address)
  if (url === null || !/^https?:$/u.test(url.protocol)) {
    throw new Error(
      `[nuxt-stack] stack.deployGuard.oldChunksFrom: «${address}» — нужен полный адрес бакета, например https://my-app.fra1.digitaloceanspaces.com`,
    )
  }
}

/** The server gets build files missing from the image from the bucket or CDN: it learns the address at
 * startup (runtime/server/old-chunks.ts). */
export function setupOldChunks(nuxt: Nuxt): void {
  nuxt.hook('nitro:config', (config) => {
    /* If a file is not in the build directory, Nitro itself returns 404 before any routes; with `fallthrough`
       the request goes further. Nitro also sets no cache rule on the directory then, which is handy: the rule is
       applied after the handler and would pin its 404 for a year. headers.ts sets the lifetime for the image's
       files. */
    for (const asset of config.publicAssets ?? []) {
      /* `_fonts`, `/_fonts` and `/_fonts/` are the same thing to Nitro. */
      const directory = `/${asset?.baseURL?.replaceAll(/^\/|\/$/gu, '') ?? ''}/`
      if (asset && CHUNK_PATHS.some((path) => directory.startsWith(path))) asset.fallthrough = true
    }
    /* Every tab polls the manifest: it lives for one second, as in Nuxt. */
    config.routeRules = {
      [MANIFEST]: { headers: { 'cache-control': 'public, max-age=1, immutable' } },
      ...config.routeRules,
    }
  })

  const handler = createResolver(import.meta.url).resolve('./runtime/server/old-chunks.ts')
  /* HEAD goes to the same handler. */
  for (const path of CHUNK_PATHS) addServerHandler({ route: `${path}**`, method: 'get', handler: { nuxt: handler } })
}
