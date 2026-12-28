/* `stack.voice`: the routes, the news of the build, the tick and the command in the pod. */

import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { addTemplate, resolveAlias } from '@nuxt/kit'
import type { Nitro } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

import { readNews } from './news.ts'
import { ROUTES } from './route-table.ts'
import { FILE_MAX_MB } from './types.ts'

export interface VoiceModuleOptions {
  /** The folder of news files, from the project's root: `changelog`. */
  news: string
  /** What the chat is called on the menu and on the profile, where «поддержка» is somebody else: «Чат с разработчиками», «Написать разработчикам». */
  chat?: ChatWords | undefined
}

export interface ChatWords {
  title: string
  write: string
}

const CHAT: ChatWords = { title: 'Чат с поддержкой', write: 'Написать поддержке' }

/** One chat has one name, on every part of the page. The frame of its tile asks for it in a project without `stack.voice` too. */
export function setupChatWords(words: ChatWords = CHAT, nuxt: Nuxt): void {
  const { dst } = addTemplate({
    filename: 'nuxt-stack/voice-chat.mjs',
    write: true,
    getContents: () =>
      `export const title = ${JSON.stringify(words.title)}\nexport const write = ${JSON.stringify(words.write)}\n`,
  })
  nuxt.options.alias['#nuxt-stack/voice/chat'] = dst
}

const pathOf = (file: string): string => fileURLToPath(new URL(file, import.meta.url))

/** The way of a file through the server takes it as a stream, as large as a file of a message may be. For `stack.server.bodyLimitsMb`. */
export const relayLimit = (baseURL: string): Record<string, number> => ({
  [`${baseURL.replace(/\/$/u, '')}/api/voice/relay`]: FILE_MAX_MB,
})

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
