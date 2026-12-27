/* `stack.telegram`: the routes over the project's `server/telegram.ts`, and the webhook told to Telegram by a deployed server. */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Nuxt } from 'nuxt/schema'

import { ROUTES } from './route-table.ts'
import { TELEGRAM_ROUTE } from './types.ts'

export function setupTelegram(nuxt: Nuxt): void {
  const server = join(nuxt.options.serverDir, 'telegram.ts')
  if (!existsSync(server)) {
    throw new Error(
      `[nuxt-stack] задан \`stack.telegram\`, а файла ${server} нет: в нём \`export default defineTelegramLink({ … })\` из \`@mttzzz/nuxt-stack/telegram/link\``,
    )
  }
  nuxt.hook('nitro:init', ({ options }) => {
    options.virtual['#nuxt-stack/telegram/project'] = `export { default } from ${JSON.stringify(server)}`
    const base = options.baseURL.replace(/\/$/u, '')
    options.virtual['#nuxt-stack/telegram/readiness'] =
      `export const readiness = ${JSON.stringify(`${base}/api/health/ready`)}`
    for (const [method, path, name] of ROUTES) {
      const handler = `#nuxt-stack/telegram/route/${name}`
      options.virtual[handler] =
        `import telegram from '#nuxt-stack/telegram/project'\nexport default telegram.routes.${name}\n`
      options.handlers.push({ route: `${TELEGRAM_ROUTE}${path}`, method, handler })
    }
    options.plugins.push(fileURLToPath(new URL('./runtime/plugin.ts', import.meta.url)))
  })
}
