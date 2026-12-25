/* СБОРКА, ПОДНЯТАЯ РАДИ ОТВЕТОВ: сервер из `.output` на свободном порту. Событий в Sentry не шлёт и задач из очереди не берёт. */

import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { isOutdated, isStandOutput } from '../test/stack/build.ts'
import type { TestStack } from '../test/stack/index.ts'
import { timing } from './site.ts'

const STACK_FILE = 'test/stack.ts'
const OUTPUT = '.output'
/* Ключ хватит и ненастоящего: он нужен ради меток Sentry, без которых у файлов браузера другие имена. */
const BUILD_COMMAND = 'SENTRY_AUTH_TOKEN=none SENTRY_DEFERRED_UPLOAD_FILE=.tmp/maps.json bun run build'

/** Сверять нечего: сборки нынешних исходников нет. */
export class NotBuiltError extends Error {
  constructor(reason: string) {
    super(`${reason}. Соберите, как выкатка: ${BUILD_COMMAND}`)
  }
}

/* Окружение, в котором проект поднимает сборку для тестов: настоящих ключей в нём нет, а совсем без своих переменных часть проектов не стартует.
   Что проду задаёт выкатка и видно в странице, приходит из окружения самой команды. */
async function environment(root: string): Promise<NodeJS.ProcessEnv> {
  const file = resolve(root, STACK_FILE)
  let project: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' }
  if (existsSync(file)) {
    const { default: stack }: { default: TestStack } = await import(file)
    project = stack.previewEnv()
  }
  return {
    ...project,
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^NUXT_(?:APP|PUBLIC)_/u.test(key))),
    PORT: '0',
    NO_COLOR: '1',
    SENTRY_DISABLED: '1',
    NUXT_TEST_MODE: '1',
    /* Файл прежней сборки он взял бы из боевого бакета, и пропавший выглядел бы своим. */
    NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM: '',
  }
}

/** Адреса всего, что сборка отдаёт файлом. */
function publicFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.(?:br|gz|zst)$/u.test(entry.name))
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('_nuxt/builds/'))
    .map((path) => path.replace(/(?:^|\/)index\.html$/u, '').replaceAll(/[#%?]/gu, encodeURIComponent))
    .map((path) => new URL(`http://site/${path}`).pathname)
}

/** С чем сверяют боевой сайт: сборка под рукой или другой сайт. */
export interface Target {
  /** Как её назвали. */
  address: string
  /** Куда идут запросы. */
  url: string
  /** Адреса файлов; у чужого сайта такого списка не взять, там они находятся по ссылкам. */
  files: string[]
  stop: () => void
}

/** Поднимает сборку проекта или ту, чей каталог назвали; всё, что напишет сервер, — в файле `log`. */
export async function startOutput(root: string, named: string | undefined, log: string): Promise<Target> {
  const output = named ?? OUTPUT
  const cwd = resolve(root, output)
  if (!existsSync(join(cwd, 'server/index.mjs'))) throw new NotBuiltError(`${output}: собранного сервера нет`)
  /* Прежняя сборка сошлась бы с боевым сайтом и выдала себя за новую. Названный каталог — чей угодно, исходники проекта ему не мерка. */
  if (named === undefined && isOutdated(root)) throw new NotBuiltError(`${output}: исходники новее сборки`)
  if (named === undefined && isStandOutput(root)) throw new NotBuiltError(`${output}: это сборка тестового стенда`)
  const env = await environment(root)
  mkdirSync(dirname(log), { recursive: true })
  const sink = openSync(log, 'w')
  /* Из каталога сборки, как в образе: из корня проекта Bun прочитал бы его `.env`. */
  const server = spawn(process.execPath, ['server/index.mjs'], { cwd, env, stdio: ['ignore', sink, sink] })
  closeSync(sink)
  const stop = (): void => {
    server.kill('SIGKILL')
  }
  /* Прервали команду — сервер не остаётся жить без неё. */
  process.once('exit', stop)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(2))

  const deadline = Date.now() + timing.startMs
  async function listening(): Promise<string> {
    const text = readFileSync(log, 'utf8')
    const port = /Listening on:? \S*:(?<port>\d+)\D/u.exec(text)?.groups?.port
    if (port !== undefined) return `http://127.0.0.1:${port}`
    if (server.exitCode !== null || server.signalCode !== null || Date.now() > deadline) {
      stop()
      throw new Error(`${output}: сервер не начал отвечать, журнал — ${log}\n${text.trim().slice(-1_000)}`)
    }
    await delay(50)
    return listening()
  }
  return { address: output, url: await listening(), files: publicFiles(join(cwd, 'public')), stop }
}
