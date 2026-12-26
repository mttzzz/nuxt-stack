/* `stack.voice`: the routes, the news of the build, the tick and the command in the pod. */

import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveAlias } from '@nuxt/kit'
import type { Nitro } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

import { readNews } from './news.ts'
import type { RouteName } from './routes.ts'

export interface VoiceModuleOptions {
  /** The folder of news files, from the project's root: `changelog`. */
  news: string
}

type Route = [method: 'GET' | 'POST' | 'PUT', path: string, name: RouteName]

const ROUTES: readonly Route[] = [
  ['GET', '', 'summary'],
  ['GET', '/news', 'news'],
  ['POST', '/seen', 'seen'],
  ['GET', '/messages', 'messages'],
  ['POST', '/messages', 'send'],
  ['POST', '/messages/:id/replies', 'reply'],
  ['POST', '/messages/read', 'read'],
  ['POST', '/files', 'ticket'],
  ['PUT', '/files', 'relay'],
  ['GET', '/files/:id/:index', 'file'],
  ['GET', '/inbox', 'inbox'],
  ['POST', '/inbox/:id/take', 'take'],
  ['POST', '/inbox/:id/answer', 'answer'],
  ['POST', '/inbox/:id/done', 'done'],
  ['GET', '/announcements', 'launches'],
  ['POST', '/announcements', 'launch'],
  ['POST', '/announcements/:id/withdraw', 'withdraw'],
  ['POST', '/announcements/:id/shown', 'shown'],
]

const pathOf = (file: string): string => fileURLToPath(new URL(file, import.meta.url))

/* A project without Sentry still names itself in the log line. */
function nameOf(root: string): string {
  const manifest = join(root, 'package.json')
  const { name }: { name?: string } = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {}
  return name ?? basename(root)
}

/* The folder may lie outside what Nuxt watches, so it is watched here: a change rebuilds the server, which reads the files again. */
function watchNews(nitro: Nitro, folder: string): void {
  let timer: NodeJS.Timeout | undefined
  const watcher = watch(folder, () => {
    clearTimeout(timer)
    /* An editor writes a file in several steps. */
    timer = setTimeout(() => void nitro.hooks.callHook('build:reload'), 100)
  })
  nitro.hooks.hook('close', () => {
    clearTimeout(timer)
    watcher.close()
  })
}

/* One file with no `node_modules`: the image of a pod holds only `.output`. */
async function buildCommand({ options }: Nitro): Promise<void> {
  const built = await Bun.build({
    entrypoints: [pathOf('./command.ts')],
    outdir: options.output.serverDir,
    naming: 'voice.mjs',
    target: 'bun',
    throw: false,
  })
  if (!built.success) {
    const why = built.logs.map(({ message }) => message).join('\n')
    throw new Error(`[nuxt-stack] не собралась команда voice.mjs:\n${why}`)
  }
}

export function setupVoice({ news }: VoiceModuleOptions, sentryProject: string | undefined, nuxt: Nuxt): void {
  const server = join(nuxt.options.serverDir, 'voice.ts')
  if (!existsSync(server)) {
    throw new Error(
      `[nuxt-stack] задан \`stack.voice\`, а файла ${server} нет: в нём \`export default defineVoice({ … })\` из \`@mttzzz/nuxt-stack/voice/server\``,
    )
  }
  if (!news) throw new Error('[nuxt-stack] не задан `stack.voice.news`: папка с файлами новостей, например `changelog`')
  const folder = resolve(nuxt.options.rootDir, resolveAlias(news, nuxt.options.alias))
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`[nuxt-stack] stack.voice.news: папки ${folder} нет`)
  }
  const project = sentryProject ?? nameOf(nuxt.options.rootDir)

  nuxt.hook('nitro:init', (nitro) => {
    const { options } = nitro
    options.virtual['#nuxt-stack/voice/project'] = `export { default } from ${JSON.stringify(server)}`
    /* A function: the files are read when the server is built, and again on each rebuild in dev. */
    options.virtual['#nuxt-stack/voice/build'] = async () =>
      `export const project = ${JSON.stringify(project)}\nexport const news = ${JSON.stringify(await readNews(folder))}\n`
    for (const [method, path, name] of ROUTES) {
      const handler = `#nuxt-stack/voice/route/${name}`
      options.virtual[handler] = `import voice from '#nuxt-stack/voice/project'\nexport default voice.routes.${name}\n`
      options.handlers.push({ route: `/api/voice${path}`, method, handler })
    }
    options.plugins.push(pathOf('./runtime/plugin.ts'))
    if (options.dev) watchNews(nitro, folder)
    else nitro.hooks.hook('compiled', () => buildCommand(nitro))
  })
}
