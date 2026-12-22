import type { Nuxt } from 'nuxt/schema'

const INSTRUMENT = 'instrument.server'

/**
 * Init Sentry — отдельным входом сборки Nitro, `instrument.server.mjs`, и первым импортом главного `index.mjs`.
 *
 * Обычный импорт порядка не даёт: тело входного чанка исполняется ПОСЛЕ чанков, которые он импортирует, то есть после всего Nitro и плагинов
 * проекта, и падение при старте в Sentry не попало бы. Отдельный вход делит с приложением только чанки самого SDK, а строка импорта,
 * вписанная в готовый чанк, ставит его раньше всех.
 */
export function addInstrumentEntry(nuxt: Nuxt, instrumentFile: string): void {
  /* Меняется готовый Nitro, а не исходный конфиг: из конфига собирается ещё и воркер пререндера, а ему Sentry не нужен. */
  nuxt.hook('nitro:init', (nitro) => {
    const { builder, inlineDynamicImports, buildPlugins } = nitro.options
    if (builder !== 'rolldown' || inlineDynamicImports) {
      throw new Error(
        '[nuxt-stack] stack.sentry: Sentry встаёт в сервер вторым входом сборки, а это умеет только сборщик Nitro `rolldown` без `inlineDynamicImports`',
      )
    }
    nitro.options.buildPlugins = [
      ...buildPlugins,
      {
        name: 'nuxt-stack:sentry-instrument',
        renderChunk(code: string, chunk: { isEntry: boolean; name: string }) {
          if (!chunk.isEntry || chunk.name === INSTRUMENT) return null
          return { code: `import './${INSTRUMENT}.mjs';\n${code}`, map: null }
        },
      },
    ]
    nitro.hooks.hook('build:config', (_nitro, { rolldown }) => {
      if (rolldown === undefined || typeof rolldown.input !== 'string') {
        throw new Error(
          '[nuxt-stack] stack.sentry: вход сборки Nitro занят другим модулем, вход Sentry добавить нельзя',
        )
      }
      rolldown.input = { index: rolldown.input, [INSTRUMENT]: instrumentFile }
      rolldown.output = { ...rolldown.output, entryFileNames: '[name].mjs' }
    })
  })
}
