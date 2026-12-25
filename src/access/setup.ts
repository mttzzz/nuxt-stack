import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { addComponent, addPlugin, addRouteMiddleware, addTemplate, createResolver } from '@nuxt/kit'
import type { Nitro } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

import { UNKNOWN_API_HANDLER } from '../version/unknown-api.ts'
import { setupEarlySession } from './early-session.ts'
import { openPages } from './public-pages.ts'
import { SERVER_ROUTES_FILE, type ServerRoute } from './server-routes.ts'
import type { AccessOptions } from './types.ts'

/* Список маршрутов — из таблицы самого Nitro: в ней и файлы проекта, и ручки модулей, и всё это после отбора по окружению. */
async function writeServerRoutes({ options, routing }: Nitro): Promise<void> {
  const routes = routing.routes.routes
    .flatMap(({ data }) => data)
    /* Ручка пакета на неизвестный `/api/**` отвечает 404 всем: охранять в ней нечего. */
    .filter(({ handler }) => handler !== UNKNOWN_API_HANDLER)
    .map(({ route, method }): ServerRoute => ({ route, method: method?.toUpperCase() || undefined }))
  await writeFile(join(options.output.dir, SERVER_ROUTES_FILE), JSON.stringify(routes, undefined, 2))
}

/** Возврат после входа на файл открывает плагин; `signInRedirect` зовут и без `stack.access`, поэтому он есть всегда. */
export function setupSignInReturn(): void {
  const resolver = createResolver(import.meta.url)
  addPlugin({ src: resolver.resolve('./runtime/file-return.client.ts'), mode: 'client' })
}

/** Права в браузере: `<Can>`, `<Cannot>` и гейт страниц. Серверная часть настройки не требует. */
export function setupAccess({ deniedRedirect, publicPages, earlySession }: AccessOptions, nuxt: Nuxt): void {
  const resolver = createResolver(import.meta.url)

  const { dst } = addTemplate({
    filename: 'nuxt-stack/access-config.mjs',
    write: true,
    getContents: () => `export const deniedRedirect = ${JSON.stringify(deniedRedirect)}\n`,
  })
  nuxt.options.alias['#nuxt-stack/access/config'] = dst

  for (const name of ['Can', 'Cannot']) {
    addComponent({ name, export: name, filePath: resolver.resolve('./runtime/components.ts') })
  }
  /* Без `prepend`: в конце списка, после middleware проекта — сначала вход, потом право. */
  addRouteMiddleware({ name: 'nuxt-stack-access', path: resolver.resolve('./runtime/page-guard.ts'), global: true })

  if (publicPages !== undefined) {
    nuxt.hook('pages:resolved', (pages) => {
      openPages(pages, publicPages)
    })
  }
  /* В dev код страницы собирается дольше, чем живёт ранний ответ. */
  if (earlySession !== false && !nuxt.options.dev) setupEarlySession(nuxt)

  nuxt.hook('nitro:init', (nitro) => {
    if (!nitro.options.dev) nitro.hooks.hook('compiled', () => writeServerRoutes(nitro))
  })
}
