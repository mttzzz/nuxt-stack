import type { Nuxt } from 'nuxt/schema'

const entriesOf = new WeakMap<Nuxt, Map<string, string>>()

/**
 * Code that runs before the application: a separate Nitro build entry, `<name>.mjs`, and the first import of the main `index.mjs`. They run in the
 * order they were added.
 *
 * A plain import does not give this order: the body of an entry chunk runs AFTER the chunks it imports, that is, after all of Nitro and the
 * project's plugins, and a crash at startup would not reach Sentry. A separate entry shares only the chunks of the SDK itself with the
 * application, and an import line written into the finished chunk puts it ahead of everything.
 */
export function addEarlyEntry(nuxt: Nuxt, name: string, file: string): void {
  const known = entriesOf.get(nuxt)
  if (known !== undefined) {
    known.set(name, file)
    return
  }
  const entries = new Map([[name, file]])
  entriesOf.set(nuxt, entries)

  /* The already created Nitro instance is changed, not the source config: the prerender worker is also built
     from the config, and it does not need this code. */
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
        /* Not `renderChunk`: the bundler itself counts these lines in the source map. */
        banner(chunk: { isEntry: boolean; name: string }) {
          if (!chunk.isEntry || entries.has(chunk.name)) return ''
          return [...entries.keys()].map((entry) => `import './${entry}.mjs';`).join('\n')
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
