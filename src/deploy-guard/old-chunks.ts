import { addServerHandler, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { ASSETS_PREFIXES } from '../storage/assets/plan.ts'

/** Пути, под которыми лежат файлы сборки. */
export const CHUNK_PATHS = ASSETS_PREFIXES.map((prefix) => `/${prefix}`)

const MANIFEST = '/_nuxt/builds/latest.json'

function assertAddress(address: string, cdnUrl: string): void {
  const url = URL.parse(address)
  if (url === null || !/^https?:$/u.test(url.protocol)) {
    throw new Error(
      `[nuxt-stack] stack.deployGuard.oldChunksFrom: «${address}» — нужен полный адрес бакета, например https://my-app.fra1.digitaloceanspaces.com`,
    )
  }
  if (cdnUrl !== '') {
    throw new Error(
      `[nuxt-stack] заданы и stack.deployGuard.oldChunksFrom, и app.cdnURL (${cdnUrl}): чанки браузер берёт с CDN и за прошлыми сборками к серверу не придёт. Оставьте что-то одно`,
    )
  }
}

/** Файлы сборки, которых нет в образе, сервер берёт из бакета (runtime/server/old-chunks.ts). */
export function setupOldChunks(address: string, nuxt: Nuxt): void {
  assertAddress(address, nuxt.options.app.cdnURL)
  /* В dev файлы сборки отдаёт Vite, и прошлых сборок у него нет. */
  if (nuxt.options.dev) return

  nuxt.hook('nitro:config', (config) => {
    /* Файла в каталоге сборки нет — Nitro сам отвечает 404 раньше любых маршрутов; с `fallthrough` запрос идёт дальше. Заодно Nitro не
       ставит каталогу правило кеша, и это кстати: правило применяется после ручки и закрепило бы её 404 на год. Файлам образа срок ставит
       headers.ts. */
    for (const asset of config.publicAssets ?? []) {
      /* `_fonts`, `/_fonts` и `/_fonts/` для Nitro — одно и то же. */
      const directory = `/${asset?.baseURL?.replaceAll(/^\/|\/$/gu, '') ?? ''}/`
      if (asset && CHUNK_PATHS.some((path) => directory.startsWith(path))) asset.fallthrough = true
    }
    /* Манифест опрашивает каждая вкладка: он живёт секунду, как у Nuxt. */
    config.routeRules = {
      [MANIFEST]: { headers: { 'cache-control': 'public, max-age=1, immutable' } },
      ...config.routeRules,
    }
  })

  const handler = createResolver(import.meta.url).resolve('./runtime/server/old-chunks.ts')
  /* HEAD идёт в ту же ручку. */
  for (const path of CHUNK_PATHS) addServerHandler({ route: `${path}**`, method: 'get', handler: { nuxt: handler } })
}
