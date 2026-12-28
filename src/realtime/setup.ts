/* `stack.realtime`: the routes over the project's `server/realtime.ts`, and its start with the server. */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Nuxt } from 'nuxt/schema'

import { REALTIME_ROUTE, ROUTES } from './route-table.ts'

/** `parts`: which of the package's own parts the portal has switched on. */
export function setupRealtime(nuxt: Nuxt, parts: readonly ('voice' | 'telegram')[]): void {
  const server = join(nuxt.options.serverDir, 'realtime.ts')
  if (!existsSync(server)) {
    throw new Error(
      `[nuxt-stack] задан \`stack.realtime\`, а файла ${server} нет: в нём \`export default defineRealtime<Topics>({ … })\` из \`@mttzzz/nuxt-stack/realtime\``,
    )
  }
  nuxt.hook('nitro:init', ({ options }) => {
    options.virtual['#nuxt-stack/realtime/project'] = `export { default } from ${JSON.stringify(server)}`
    options.virtual['#nuxt-stack/realtime/parts'] = [
      ...parts.map((part) => `import ${part} from '#nuxt-stack/${part}/project'`),
      `export const parts = [${parts.map((part) => `${part}.live`).join(', ')}]`,
    ].join('\n')
    for (const [method, path, name] of ROUTES) {
      const handler = `#nuxt-stack/realtime/route/${name}`
      options.virtual[handler] =
        `import realtime from '#nuxt-stack/realtime/project'\nexport default realtime.routes.${name}\n`
      options.handlers.push({ route: `${REALTIME_ROUTE}${path}`, method, handler })
    }
    /* Before every other one: a middleware of the project may read the database. */
    options.handlers.unshift({
      route: '/**',
      middleware: true,
      handler: fileURLToPath(new URL('./runtime/turns.ts', import.meta.url)),
    })
    options.plugins.push(fileURLToPath(new URL('./runtime/plugin.ts', import.meta.url)))
  })
}
