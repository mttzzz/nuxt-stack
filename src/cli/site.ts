/* САЙТ ГЛАЗАМИ ПОСЕТИТЕЛЯ — общее у `compare` и `check:live`: запрос без входа и то, что ответ говорит о своей сборке. */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { retryOnFreshConnection } from '../net/index.ts'
import { BUILD_HEADER } from '../version/watch.ts'

/** Меняют только тесты пакета: проекту этот модуль недоступен. */
export const timing = {
  /** Сколько ждать ответа сайта, вместе с повтором. */
  answerMs: 20_000,
  /** Сколько сборке даётся на старт. */
  startMs: 60_000,
}

/* Страницу браузер просит переходом, а файлы и ручки — уже из неё, и по `Accept` сервер их различает: переходу он запрещает кеш. */
const NOT_PAGE = /\.[a-z\d]+$|^\/api\//iu

export interface Answer {
  status: number
  headers: Headers
  /** Уже распакованное. */
  body: Buffer
}

export interface Question extends RequestInit {
  headers?: Record<string, string>
}

/** Ответ сайта. Обрыв повторяется один раз, на новом соединении: запросов сотни, и один сорвавшийся о сайте ничего не говорит. */
export async function ask(url: string, { headers, ...init }: Question = {}): Promise<Answer> {
  const accept = NOT_PAGE.test(new URL(url).pathname) ? '*/*' : 'text/html,*/*;q=0.8'
  try {
    return await retryOnFreshConnection(
      async ({ fresh, leftMs }) => {
        const response = await fetch(url, {
          redirect: 'manual',
          ...init,
          headers: { accept, 'user-agent': 'nuxt-stack-check', ...headers },
          keepalive: !fresh,
          signal: AbortSignal.timeout(leftMs),
        })
        return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) }
      },
      { budgetMs: timing.answerMs, retryError: () => true },
    )
  } catch (error) {
    throw new Error(`${url} не отвечает: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

/** Главная страница, а если она уводит на другую — та. С самого `origin` запрос не уходит: сборка под рукой увела бы на боевой сайт. */
export async function askHome(origin: string, headers: Record<string, string> = {}): Promise<Answer> {
  const home = await ask(`${origin}/`, { headers })
  const location = home.headers.get('location')
  if (location === null) return home
  const { pathname, search } = new URL(location, origin)
  return ask(`${origin}${pathname}${search}`, { headers })
}

/** Адрес сайта из командной строки, без косой черты в конце. */
export function siteAddress(text = ''): string {
  const url = URL.parse(text)
  if (url === null || url.href !== `${url.origin}/`) {
    throw new Error(`«${text}» — нужен адрес сайта целиком и без пути: https://my-app.example.com`)
  }
  return url.origin
}

/** Сколько секунд браузер хранит ответ, не переспрашивая. */
export const maxAge = (headers: Headers): number =>
  Number(/\bmax-age=(?<seconds>\d+)/u.exec(headers.get('cache-control') ?? '')?.groups?.seconds ?? 0)

/** Что страница говорит о сборке, которая её отдала. Чего нет, того сайт о себе не сообщает. */
export interface BuildFacts {
  /** `buildId` Nuxt: свой у каждой сборки. */
  build: string | undefined
  /** `SENTRY_RELEASE` сборки; у выкатки это коммит. */
  release: string | undefined
  /** Версия этого пакета. */
  stack: string | undefined
}

export function readFacts({ headers, body }: Answer): BuildFacts {
  const html = body.toString()
  const find = (pattern: RegExp): string | undefined => pattern.exec(html)?.groups?.value
  return {
    build: headers.get(BUILD_HEADER) ?? find(/\bbuildId:"(?<value>[^"]+)"/u),
    release: find(/\bsentry:\{[^}]*\brelease:"(?<value>[^"]+)"/u),
    stack: find(/"nuxt-stack\.early-beacon","version":"(?<value>[^"]+)"/u),
  }
}

/** The facts of a site: what its home page says, and the build from the manifest when neither a header nor the page names it (no scripts, no
    deploy guard). `url` is where to ask. */
export async function siteFacts(url: string, home: Answer, headers: Record<string, string> = {}): Promise<BuildFacts> {
  const facts = readFacts(home)
  if (facts.build !== undefined) return facts
  const { body } = await ask(`${url}/_nuxt/builds/latest.json`, { headers })
  return { ...facts, build: /"id":"(?<value>[^"]+)"/u.exec(body.toString())?.groups?.value }
}

/** Каталог команды в проекте: `result.json` в нём читает робот. */
export function writeResult(directory: string, result: object): void {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'result.json'), `${JSON.stringify(result, undefined, 2)}\n`)
}
