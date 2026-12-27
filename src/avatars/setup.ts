/* `stack.avatars`: the routes over the project's `server/avatars.ts`. */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { Nuxt } from 'nuxt/schema'

import { ROUTES } from './route-table.ts'
import { AVATAR_ROUTE } from './types.ts'

export function setupAvatars(nuxt: Nuxt): void {
  const server = join(nuxt.options.serverDir, 'avatars.ts')
  if (!existsSync(server)) {
    throw new Error(
      `[nuxt-stack] задан \`stack.avatars\`, а файла ${server} нет: в нём \`export default defineAvatars({ … })\` из \`@mttzzz/nuxt-stack/avatars\``,
    )
  }
  nuxt.hook('nitro:init', ({ options }) => {
    for (const [method, path, name] of ROUTES) {
      const handler = `#nuxt-stack/avatars/route/${name}`
      options.virtual[handler] =
        `import avatars from ${JSON.stringify(server)}\nexport default avatars.routes.${name}\n`
      options.handlers.push({ route: `${AVATAR_ROUTE}${path}`, method, handler })
    }
  })
}
