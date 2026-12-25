import type { Nuxt } from 'nuxt/schema'

const entriesOf = new WeakMap<Nuxt, Map<string, string>>()

/**
 * Код, который исполняется раньше приложения: отдельный вход сборки Nitro, `<name>.mjs`, и первый импорт главного `index.mjs`. Идут в том порядке,
 * в каком добавлены.
 *
 * Обычный импорт порядка не даёт: тело входного чанка исполняется ПОСЛЕ чанков, которые он импортирует, то есть после всего Nitro и плагинов
 * проекта, и падение при старте в Sentry не попало бы. Отдельный вход делит с приложением только чанки самого SDK, а строка импорта,
 * вписанная в готовый чанк, ставит его раньше всех.
 */
export function addEarlyEntry(nuxt: Nuxt, name: string, file: string): void {
  const known = entriesOf.get(nuxt)
  if (known !== undefined) {
    known.set(name, file)
    return
  }
  const entries = new Map([[name, file]])
  entriesOf.set(nuxt, entries)

  /* Меняется готовый Nitro, а не исходный конфиг: из конфига собирается ещё и воркер пререндера, а ему этот код не нужен. */
  nuxt.hook('nitro:init', (nitro) => {
    const { builder, inlineDynamicImports, buildPlugins } = nitro.options
    if (builder !== 'rolldown' || inlineDynamicImports) {
      throw new Error(
        '[nuxt-stack] stack.sentry и stack.requiredEnv встают в сервер отдельными входами сборки, а это умеет только сборщик Nitro `rolldown` без `inlineDynamicImports`',
      )
    }
    nitro.options.buildPlugins = [
      ...buildPlugins,
      {
        name: 'nuxt-stack:early-entries',
        renderChunk(code: string, chunk: { isEntry: boolean; name: string }) {
          if (!chunk.isEntry || entries.has(chunk.name)) return null
          return { code: [...entries.keys()].map((entry) => `import './${entry}.mjs';\n`).join('') + code, map: null }
        },
      },
    ]
    nitro.hooks.hook('build:config', (_nitro, { rolldown }) => {
      if (rolldown === undefined || typeof rolldown.input !== 'string') {
        throw new Error(
          '[nuxt-stack] вход сборки Nitro занят другим модулем: stack.sentry и stack.requiredEnv свои входы добавить не могут',
        )
      }
      rolldown.input = { index: rolldown.input, ...Object.fromEntries(entries) }
      rolldown.output = { ...rolldown.output, entryFileNames: '[name].mjs' }
    })
  })
}
