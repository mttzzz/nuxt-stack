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

/* The route list comes from Nitro's own table: it has project files and module endpoints, all after filtering by environment. */
async function writeServerRoutes({ options, routing }: Nitro): Promise<void> {
  const routes = routing.routes.routes
    .flatMap(({ data }) => data)
    /* The package endpoint for an unknown `/api/**` answers 404 to everyone: there is nothing to guard in it. */
    .filter(({ handler }) => handler !== UNKNOWN_API_HANDLER)
    .map(({ route, method }): ServerRoute => ({ route, method: method?.toUpperCase() || undefined }))
  await writeFile(join(options.output.dir, SERVER_ROUTES_FILE), JSON.stringify(routes, undefined, 2))
}

/** When sign-in returns to a file, the plugin opens it; `signInRedirect` is also called without
 *  `stack.access`, so the plugin is always there. */
export function setupSignInReturn(): void {
  const resolver = createResolver(import.meta.url)
  addPlugin({ src: resolver.resolve('./runtime/file-return.client.ts'), mode: 'client' })
}

/** Permissions in the browser: `<Can>`, `<Cannot>` and the page gate. The server side needs no setup. */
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
  /* No `prepend`: at the end of the list, after the project's middleware — sign-in first, then permission. */
  addRouteMiddleware({ name: 'nuxt-stack-access', path: resolver.resolve('./runtime/page-guard.ts'), global: true })

  if (publicPages !== undefined) {
    nuxt.hook('pages:resolved', (pages) => {
      openPages(pages, publicPages)
    })
  }
  /* In dev the page code takes longer to build than the early response lasts. */
  if (earlySession !== false && !nuxt.options.dev) setupEarlySession(nuxt)

  nuxt.hook('nitro:init', (nitro) => {
    if (!nitro.options.dev) nitro.hooks.hook('compiled', () => writeServerRoutes(nitro))
  })
}
