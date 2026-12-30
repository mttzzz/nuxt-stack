import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { addServerHandler } from '@nuxt/kit'
import { runtimeDir } from 'nitro/meta'
import type { Nuxt } from 'nuxt/schema'

import { headerPolicy } from './headers.ts'
import { searchPolicy } from './search.ts'
import type { HeadersOptions, ServerOptions } from './types.ts'

const pathOf = (file: string): string => fileURLToPath(new URL(file, import.meta.url))

/** Security headers of every response. They need no custom server entry: this is a Nitro plugin. */
export function setupHeaders({ frameAncestors = ["'self'"] }: HeadersOptions, nuxt: Nuxt): void {
  nuxt.hook('nitro:init', ({ options }) => {
    options.virtual['#nuxt-stack/headers'] = `export const policy = ${JSON.stringify(headerPolicy(frameAncestors))}`
    /* First: the preset's entry and dev read `fetch` right after the synchronous plugins,
       and they would no longer see a plugin placed after an asynchronous one. */
    options.plugins.unshift(pathOf('./runtime/headers.ts'))
  })
}

/** Closes the site to search engines; `open` lists the pages that stay visible anyway. */
export function setupSearch(open: readonly string[], nuxt: Nuxt): void {
  /* In dev unhead complains about every page without a description until it sees the ban in the markup: it knows nothing of the header. */
  if (nuxt.options.dev && open.length === 0) {
    const { head } = nuxt.options.app
    head.meta = [...(head.meta ?? []), { name: 'robots', content: 'noindex, nofollow' }]
  }
  addServerHandler({ route: '/robots.txt', handler: { nitro3: pathOf('./runtime/robots.ts') } })
  nuxt.hook('nitro:init', ({ options }) => {
    /* Nitro serves the project's file before the handler, and its `Disallow` would hide the ban itself from the search engine. */
    if (options.publicAssets.some(({ dir }) => existsSync(join(dir, 'robots.txt')))) {
      throw new Error(
        '[nuxt-stack] у проекта свой `public/robots.txt`, а `stack.search` закрывает сайт от поиска: удалите файл, его отдаёт пакет',
      )
    }
    const policy = searchPolicy(open, nuxt.options.app.buildAssetsDir)
    options.virtual['#nuxt-stack/search'] = `export const policy = ${JSON.stringify(policy)}`
    options.plugins.unshift(pathOf('./runtime/search.ts'))
  })
}

/** Installs the package's entry into the production build and passes the settings to it. `relay`: a file that wraps the sockets, for the
 *  build of a test stand (`src/test/stack/setup.ts`). */
export function setupServer(
  { idleTimeoutSeconds = 255, bodyLimitsMb = {}, websocket = false }: ServerOptions,
  nuxt: Nuxt,
  relay?: string,
): void {
  const { nitro } = nuxt.options
  /* Without the flag Nitro does not start sockets in dev. */
  if (websocket !== false) nitro.features = { ...nitro.features, websocket: true }

  /* The options of the ready Nitro instance are changed, not `nuxt.options.nitro`: the preset is already
     chosen here, and the prerender worker, which Nitro builds from the source config, keeps its own entry. */
  nuxt.hook('nitro:init', ({ options }) => {
    /* The dev server's entry belongs to Nitro itself: replacing it would start a second server on a busy port. */
    /* oxlint-disable-next-line no-underscore-dangle -- Nuxt has only this flag for `nuxt prepare` */
    if (options.dev || nuxt.options._prepare) return

    /* Each of these mismatches would otherwise stay silent until production. */
    if (options.preset !== 'bun') {
      throw new Error(
        `[nuxt-stack] вход пакета работает только с пресетом Nitro \`bun\`, а выбран \`${options.preset}\`: уберите свои \`nitro.preset\`, \`NITRO_PRESET\` и \`--preset\` или задайте \`stack.server: false\``,
      )
    }
    if (nitro.entry !== undefined) {
      throw new Error('[nuxt-stack] у проекта свой `nitro.entry`: уберите его или задайте `stack.server: false`')
    }
    if (options.serverEntry && options.serverEntry.handler) {
      throw new Error(
        `[nuxt-stack] настройки сервера из ${options.serverEntry.handler} вход пакета не читает: перенесите их в \`stack.server\` и удалите файл`,
      )
    }
    if (websocket === false && (options.features.websocket ?? options.experimental.websocket)) {
      throw new Error(
        '[nuxt-stack] в Nitro включены веб-сокеты, а `stack.server.websocket` не задан: задайте путь и лимиты или снимите флаг Nitro',
      )
    }

    const vague = Object.keys(bodyLimitsMb).find((address) =>
      address.split('/').some((part) => part !== '*' && part.includes('*')),
    )
    if (vague !== undefined) {
      throw new Error(
        `[nuxt-stack] stack.server.bodyLimitsMb: «${vague}» - звёздочка заменяет ровно одну часть пути целиком, например /api/files/*/content`,
      )
    }

    /* What the project did not enable is not imported into the build. */
    const sockets = websocket === false ? 'undefined' : `createSockets(${JSON.stringify(websocket)})`
    options.virtual['#nuxt-stack/server'] = [
      websocket === false ? '' : `import { createSockets } from ${JSON.stringify(pathOf('./websocket.ts'))}`,
      relay === undefined
        ? `export const sockets = ${sockets}`
        : `import { withRelay } from ${JSON.stringify(relay)}\nexport const sockets = withRelay(${sockets})`,
      /* An internal Nitro module: publicly Nitro exposes only `defineTask` and `runTask`. */
      options.experimental.tasks
        ? `export { startScheduleRunner } from ${JSON.stringify(join(runtimeDir, 'internal/task.mjs'))}`
        : 'export const startScheduleRunner = undefined',
      `export const idleTimeoutSeconds = ${JSON.stringify(idleTimeoutSeconds)}`,
      `export const bodyLimitsMb = ${JSON.stringify(bodyLimitsMb)}`,
    ].join('\n')
    options.entry = pathOf('./entry.ts')
  })
}
