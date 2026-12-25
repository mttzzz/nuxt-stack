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

/** Защитные заголовки каждого ответа. Свой вход сервера им не нужен: это плагин Nitro. */
export function setupHeaders({ frameAncestors = ["'self'"] }: HeadersOptions, nuxt: Nuxt): void {
  nuxt.hook('nitro:init', ({ options }) => {
    options.virtual['#nuxt-stack/headers'] = `export const policy = ${JSON.stringify(headerPolicy(frameAncestors))}`
    /* Первым: вход пресета и dev берут `fetch` сразу после синхронных плагинов, а плагин после асинхронного они бы уже не увидели. */
    options.plugins.unshift(pathOf('./runtime/headers.ts'))
  })
}

/** Закрывает сайт от поисковиков; `open` — страницы, которые видны всё равно. */
export function setupSearch(open: readonly string[], nuxt: Nuxt): void {
  /* In dev unhead complains about every page without a description until it sees the ban in the markup: it knows nothing of the header. */
  if (nuxt.options.dev && open.length === 0) {
    const { head } = nuxt.options.app
    head.meta = [...(head.meta ?? []), { name: 'robots', content: 'noindex, nofollow' }]
  }
  addServerHandler({ route: '/robots.txt', handler: { nitro3: pathOf('./runtime/robots.ts') } })
  nuxt.hook('nitro:init', ({ options }) => {
    /* Файл проекта Nitro отдаёт раньше ручки, а его `Disallow` спрятал бы от поисковика сам запрет. */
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

/** Ставит вход пакета в прод-сборку и передаёт ему настройки. */
export function setupServer(
  { idleTimeoutSeconds = 255, bodyLimitsMb = {}, websocket = false }: ServerOptions,
  nuxt: Nuxt,
): void {
  const { nitro } = nuxt.options
  /* Без флага Nitro не поднимает сокеты в dev. */
  if (websocket !== false) nitro.features = { ...nitro.features, websocket: true }

  /* Меняются опции готового Nitro, а не `nuxt.options.nitro`: пресет здесь уже выбран, а воркер пререндера, который Nitro собирает
     из исходного конфига, сохраняет свой вход. */
  nuxt.hook('nitro:init', ({ options }) => {
    /* Вход dev-сервера принадлежит самому Nitro: подмена подняла бы второй сервер на занятом порту. */
    /* oxlint-disable-next-line no-underscore-dangle -- признак `nuxt prepare` у Nuxt только такой */
    if (options.dev || nuxt.options._prepare) return

    /* Каждое из этих расхождений иначе молчало бы до прода. */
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

    /* Что проект не включал, то в сборку не импортируется. */
    options.virtual['#nuxt-stack/server'] = [
      websocket === false
        ? 'export const sockets = undefined'
        : `import { createSockets } from ${JSON.stringify(pathOf('./websocket.ts'))}\nexport const sockets = createSockets(${JSON.stringify(websocket)})`,
      /* Внутренний модуль Nitro: наружу он отдаёт только `defineTask` и `runTask`. */
      options.experimental.tasks
        ? `export { startScheduleRunner } from ${JSON.stringify(join(runtimeDir, 'internal/task.mjs'))}`
        : 'export const startScheduleRunner = undefined',
      `export const idleTimeoutSeconds = ${JSON.stringify(idleTimeoutSeconds)}`,
      `export const bodyLimitsMb = ${JSON.stringify(bodyLimitsMb)}`,
    ].join('\n')
    options.entry = pathOf('./entry.ts')
  })
}
