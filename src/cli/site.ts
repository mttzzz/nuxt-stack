/* THE SITE AS A VISITOR SEES IT, shared by `compare` and `check:live`: a request without login
   and what the response says about its build. */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { retryOnFreshConnection } from '../net/index.ts'
import { BUILD_HEADER } from '../version/watch.ts'

/** Changed only by the package's tests: this module is not accessible to a project. */
export const timing = {
  /** How long to wait for the site's response, including the retry. */
  answerMs: 20_000,
  /** How long a build is given to start. */
  startMs: 60_000,
}

/* A browser requests a page by navigation, but requests files and endpoints from within that page; the server
   tells them apart by `Accept`: it forbids caching for a navigation. */
const NOT_PAGE = /\.[a-z\d]+$|^\/api\//iu

export interface Answer {
  status: number
  headers: Headers
  /** Already decompressed. */
  body: Buffer
}

export interface Question extends RequestInit {
  headers?: Record<string, string>
}

/** The site's response. A dropped connection is retried once, on a new one: with hundreds of requests,
 *  one failure says nothing about the site. */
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

/** The home page, or the page it redirects to. The request never leaves `origin`:
 *  the build at hand would send it off to the production site. */
export async function askHome(origin: string, headers: Record<string, string> = {}): Promise<Answer> {
  const home = await ask(`${origin}/`, { headers })
  const location = home.headers.get('location')
  if (location === null) return home
  const { pathname, search } = new URL(location, origin)
  return ask(`${origin}${pathname}${search}`, { headers })
}

/** The site address from the command line, without a trailing slash. */
export function siteAddress(text = ''): string {
  const url = URL.parse(text)
  if (url === null || url.href !== `${url.origin}/`) {
    throw new Error(`«${text}» — нужен адрес сайта целиком и без пути: https://my-app.example.com`)
  }
  return url.origin
}

/** How many seconds the browser keeps the response without revalidating. */
export const maxAge = (headers: Headers): number =>
  Number(/\bmax-age=(?<seconds>\d+)/u.exec(headers.get('cache-control') ?? '')?.groups?.seconds ?? 0)

/** What the page says about the build that served it. Whatever is missing, the site does not report about itself. */
export interface BuildFacts {
  /** Nuxt `buildId`: unique to each build. */
  build: string | undefined
  /** The build's `SENTRY_RELEASE`; for a rollout it is the commit. */
  release: string | undefined
  /** Version of this package. */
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

/** The command's directory in the project: a robot reads `result.json` in it. */
export function writeResult(directory: string, result: object): void {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'result.json'), `${JSON.stringify(result, undefined, 2)}\n`)
}
