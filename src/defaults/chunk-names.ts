/* CHUNK NAMES. The browser keeps a chunk for a year, so a rollout renames only what changed,
   and an unchanged name has unchanged content. */

import { addVitePlugin } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

/* Mark in whose place Vite later writes the preload list. */
const PRELOAD_MARK = /(?<=__VITE_PRELOAD__)[\da-f]{32}/gu

/* With an isolated install the package path contains its version, and Vue and Vite mix the module path into the code
   before the file gets its name: every package update would rename the entry file and the login page,
   in which not a single line changed. */
export function setupChunkNames({ options: { vite } }: Nuxt): void {
  /* `scoped` style ID. */
  vite.vue = {
    ...vite.vue,
    features: {
      componentIdGenerator: (path, source, isProduction, getHash) =>
        getHash(path.replace(/^.*node_modules\//u, '') + (isProduction ? source : '')),
      ...vite.vue?.features,
    },
  }
  /* A plugin, not `vite.build`: the settings it sees already contain the project's own value. */
  addVitePlugin(
    {
      name: 'nuxt-stack:chunk-names',
      /* With short export names (`t`, `n`, `r`), an edit to one page shifts them for everyone who imports
         from the same file, and after a rollout a tab downloads almost everything again. */
      outputOptions: (options) => ({ ...options, minifyInternalExports: options.minifyInternalExports ?? false }),
      /* The path hash in the mark is replaced with the number of its position in the file. Marks must not be
         identical: the minifier would merge the imports from the two branches of a conditional, and one would
         be left without its styles. The length is unchanged, so the source map stays valid. */
      renderChunk(code) {
        let place = 0
        const numbered = code.replaceAll(PRELOAD_MARK, () => (place++).toString(16).padStart(32, '0'))
        return place === 0 ? null : { code: numbered, map: null }
      },
      generateBundle: {
        order: 'pre',
        /* Vite appends the preload list after hashing, by walking the imports. Nuxt hides the entry file name
           behind `#entry`, it is not part of the chunk hash, so an edit to shared styles would change a chunk's
           content under the same name. Everything the entry pulls in is already loaded by this time, so we do
           not let the walk go there. */
        handler(_options, bundle) {
          const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
          const entry = chunks.find((chunk) => chunk.isEntry && chunk.name === 'entry')?.fileName
          for (const chunk of chunks) {
            if (!chunk.isEntry) chunk.imports = chunk.imports.filter((name) => name !== entry)
          }
        },
      },
    },
    { server: false, dev: false },
  )
}
