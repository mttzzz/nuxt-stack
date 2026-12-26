import { addVitePlugin } from '@nuxt/kit'

import { ASSETS_PREFIXES } from '../storage/assets/plan.ts'

/* The module Nuxt makes of `src="/logo.svg"`: its default export is the address of a file in `public/`. */
const PUBLIC_FILE = /^\0virtual:public\?(?<path>.+)$/u

/* Nuxt leads that address to `app.cdnURL`, but the rollout publishes only the build there: the names in `public/` have no hash, and
   the year they would spend in caches would keep the old picture. So such a file is asked for where it lies, on the site itself. */
export function keepPublicFilesAtHome(): void {
  addVitePlugin(
    {
      name: 'nuxt-stack:public-files',
      /* Before Nuxt's own plugin, which answers for the same module. */
      enforce: 'pre',
      load: {
        order: 'pre',
        filter: { id: PUBLIC_FILE },
        handler(id) {
          const path = decodeURIComponent(PUBLIC_FILE.exec(id)?.groups?.path ?? '')
          if (ASSETS_PREFIXES.some((prefix) => path.startsWith(`/${prefix}`))) return undefined
          /* The path stays whole in the script: `nuxt-stack compare` finds the files of a site by it. */
          return `import { baseURL } from '#internal/nuxt/paths'\nexport default baseURL().replace(/\\/$/, '') + ${JSON.stringify(path)}`
        },
      },
    },
    { dev: false },
  )
}
