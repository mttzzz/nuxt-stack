/* THE SITE RIGHT AFTER A ROLLOUT: what neither the tests on the test stand nor the pod probe can see:
   compression and cache behind the gateway, sign-in from its own address, the path to Sentry. No sign-in,
   no emails and no writes. The project settings say what to expect, so the command is run from
   the project root. */

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { loadNuxtConfig } from '@nuxt/kit'

import type { ModuleOptions } from '../module.ts'
import { formPage } from '../test/open-pages.ts'
import {
  type Answer,
  ask,
  askHome,
  type BuildFacts,
  maxAge,
  type Question,
  readFacts,
  siteAddress,
  siteFacts,
  writeResult,
} from './site.ts'

const DIRECTORY = '.tmp/check-live'
const YEAR_SECONDS = 31_536_000
/* The build does not compress files smaller than this. */
const MIN_COMPRESSED_BYTES = 1024
/* Other users' sessions and lists of people: no portal serves them to outsiders. Reads only: if an endpoint
   turns out to be open, a guest request changes nothing. */
const CLOSED_AUTH_READS = ['/list-sessions', '/admin/list-users', '/admin/get-user']
/* What the portal answers to an invalid address. Where strangers are refused, the check of the address
   itself is never reached. */
const SIGN_IN_ANSWERS = { refuse: '403 EMAIL_NOT_ALLOWED', allow: '400 INVALID_EMAIL' } as const

/** Ways to sign in, `--sign-in`: the endpoint and what it is asked. The answers of the first depend on `--unknown-email`, the other says less. */
const SIGN_IN_WAYS = {
  code: { path: '/email-otp/send-verification-otp', body: { email: 'check', type: 'sign-in' } },
  password: { path: '/sign-in/email', body: { email: 'check', password: 'check' } },
} as const

const isSignInWay = (way: string): way is keyof typeof SIGN_IN_WAYS => Object.hasOwn(SIGN_IN_WAYS, way)

export type CheckState = 'ok' | 'failed' | 'skipped'

export interface LiveCheck {
  name: string
  state: CheckState
  /** What was seen; for `failed`, what is wrong; for `skipped`, why it was not checked. */
  detail: string
}

export interface LiveResult {
  /** `passed` is exit code 0, `failed` is 1, `unknown` is 2: the site did not answer or the command was called wrong. */
  verdict: 'passed' | 'failed' | 'unknown'
  /** Why the check could not be done; only for `unknown`. */
  problem?: string
  live?: { address: string } & BuildFacts
  checks: LiveCheck[]
}

type Verdict = [state: CheckState, detail: string]

interface Context {
  origin: string
  /** Home page. */
  home: Answer
  stack: ModuleOptions
  hasScripts: boolean
  hasBetterAuth: boolean
  /** `--closed`. */
  closed: string | undefined
  /** `--sign-in`. */
  signInWay: keyof typeof SIGN_IN_WAYS
  /** Sign-in form answers the project expects: `--unknown-email`. */
  signInAnswers: readonly string[]
  /** Queries the site itself; `path` is from the root. */
  get: (path: string, question?: Question) => Promise<Answer>
}

function parseJson({ body }: Answer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body.toString())
    return typeof value === 'object' && value !== null ? { ...value } : {}
  } catch {
    return {}
  }
}

const brief = ({ status, body }: Answer): string =>
  `${String(status)} ${body.toString().replaceAll(/\s+/gu, ' ').slice(0, 160)}`.trim()

async function checkReadiness({ get }: Context): Promise<Verdict> {
  const answer = await get('/api/health/ready')
  if (answer.status === 200 && parseJson(answer).status === 'ready') return ['ok', 'ready']
  /* A site without a database has nothing to wait for at startup, and it has no readiness probe. */
  if (answer.status === 404 && (await get('/api/health')).status === 200)
    return ['ok', 'своей пробы нет, /api/health — 200']
  return ['failed', brief(answer)]
}

/** How the build file arrived. */
function assetVerdict({ status, headers, body }: Answer): Verdict {
  const encoding = headers.get('content-encoding')
  if (status !== 200) return ['failed', `код ${String(status)}`]
  if (encoding === null && body.length >= MIN_COMPRESSED_BYTES) {
    return ['failed', `без сжатия, ${String(Math.round(body.length / 1024))} КБ`]
  }
  if (maxAge(headers) < YEAR_SECONDS)
    return ['failed', `кеш не на год: ${headers.get('cache-control') ?? 'заголовка нет'}`]
  return ['ok', `${encoding ?? 'мелкий, сжимать нечего'}, кеш на год`]
}

/* From the CDN or from the site itself: the same place the browser gets the files from. */
async function checkAssets({ origin, home, hasScripts }: Context): Promise<{ entry: Verdict; chunk: Verdict }> {
  const none: Verdict = ['skipped', 'сайт без скриптов']
  if (!hasScripts) return { entry: none, chunk: none }
  const src = /<script type="module" src="(?<src>[^"]+)"/u.exec(home.body.toString())?.groups?.src
  if (src === undefined) return { entry: ['failed', 'в странице его нет'], chunk: ['skipped', 'узнать не из чего'] }
  const url = new URL(src, origin)
  const entry = await ask(url.href)
  const links = new Set(entry.body.toString().match(/(?<=["'`])\.\/[\w-]+\.js(?=["'`])/gu))
  /* Several: compression does not show on a small one. */
  const chunks = await Promise.all(
    [...links].slice(0, 5).map(async (link) => assetVerdict(await ask(new URL(link, url).href))),
  )
  const broken = chunks.find(([state]) => state === 'failed')
  return { entry: assetVerdict(entry), chunk: broken ?? chunks[0] ?? ['skipped', 'других файлов у сайта нет'] }
}

async function checkUnknownChunk({ get }: Context): Promise<Verdict> {
  /* A new name every time: the answer must not come from anyone's cache. */
  const { status, headers } = await get(`/_nuxt/check-${crypto.randomUUID()}.js`)
  if (status !== 404) return ['failed', `код ${String(status)} вместо 404`]
  return maxAge(headers) > 0
    ? ['failed', `404 закеширован: ${headers.get('cache-control') ?? ''}`]
    : ['ok', '404 без кеша']
}

async function checkClosedHandler({ closed, get }: Context): Promise<Verdict> {
  if (closed === undefined) return ['skipped', 'не названа: --closed /api/…']
  const answer = await get(closed)
  return answer.status === 401 ? ['ok', `${closed} — 401`] : ['failed', `${closed}: гость получил ${brief(answer)}`]
}

async function checkClosedAuth({ hasBetterAuth, get }: Context): Promise<Verdict> {
  if (!hasBetterAuth) return ['skipped', 'Better Auth в проекте нет']
  const answers = await Promise.all(CLOSED_AUTH_READS.map((path) => get(`/api/auth${path}`)))
  const open = CLOSED_AUTH_READS.filter((_path, index) => answers[index]?.status !== 404)
  return open.length > 0 ? ['failed', `отвечают снаружи: ${open.join(', ')}`] : ['ok', '404']
}

/* The address is invalid: with open registration a real-looking one would get an email, and whether it is
   open cannot be seen from outside. `Origin` is that of the site's own page: without it Better Auth would
   answer even where it does not let in people from the site's own address. */
async function checkSignIn({ hasBetterAuth, signInWay, signInAnswers, origin, get }: Context): Promise<Verdict> {
  if (!hasBetterAuth) return ['skipped', 'Better Auth в проекте нет']
  const { path, body } = SIGN_IN_WAYS[signInWay]
  const answer = await get(`/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  })
  if (answer.status === 429) return ['skipped', '429: предел запросов, повторите позже']
  const outcome = `${String(answer.status)} ${String(parseJson(answer).code)}`
  if (signInAnswers.includes(outcome)) return ['ok', outcome]
  return ['failed', `ждали ${signInAnswers.join(' или ')}, пришло ${brief(answer)}`]
}

async function checkTunnel({ stack: { sentry }, get }: Context): Promise<Verdict> {
  if (sentry === false || sentry.client === false) return ['skipped', 'браузерного Sentry у проекта нет']
  /* A report of zero losses: Sentry will verify the key, and there is nothing to create from the report. */
  const envelope = [
    { dsn: sentry.dsn },
    { type: 'client_report' },
    { timestamp: Date.now() / 1000, discarded_events: [] },
  ]
  const answer = await get('/api/sentry-tunnel', {
    method: 'POST',
    body: envelope.map((part) => JSON.stringify(part)).join('\n'),
  })
  if (answer.status === 204) return ['failed', 'серверный Sentry выключен']
  if (answer.status !== 200) return ['failed', brief(answer)]
  const { status } = parseJson(answer)
  return status === 200 ? ['ok', 'Sentry принимает'] : ['failed', `Sentry отвечает кодом ${String(status)}`]
}

/* A form the server fails to draw answers with the shell: guests wait for the app as before, and nothing else here notices. */
async function checkDrawnForms(origin: string, addresses: readonly string[]): Promise<Verdict> {
  await Promise.all(addresses.map((address) => formPage(origin + address)))
  return ['ok', addresses.join(', ')]
}

/* `<img>` and the icons of the tab. */
const PICTURE = /<(?:img\b[^>]*?\ssrc|link\b(?=[^>]*\brel="[^"]*icon")[^>]*?\shref)="(?<address>[^"]+)"/gu

/* The addresses of a build start at the CDN, where a file of the site itself may be missing: on a stand without a CDN nobody sees it.
   Somebody else's picture is not ours to judge: a foreign server may refuse a program. */
async function checkPictures({ origin, home }: Context, others: readonly string[]): Promise<Verdict> {
  const pages = [home, ...(await Promise.all(others.map((path) => ask(origin + path))))].map(({ body }) =>
    body.toString(),
  )
  const cdn = URL.parse(/\bcdnURL:"(?<url>[^"]+)"/u.exec(pages[0] ?? '')?.groups?.url ?? '')?.origin
  const pictures = new Set(
    pages.flatMap((page) =>
      [...page.matchAll(PICTURE)].flatMap(({ groups }) => {
        const url = URL.parse(groups?.address?.replaceAll('&amp;', '&') ?? '', origin)
        return url !== null && [origin, cdn].includes(url.origin) ? [url.href] : []
      }),
    ),
  )
  if (pictures.size === 0) return ['skipped', 'none in the HTML of the pages']
  const answers = await Promise.all(
    [...pictures].map(async (url) => {
      const { status, headers } = await ask(url)
      const type = headers.get('content-type') ?? 'no type'
      return status === 200 && type.startsWith('image/') ? [] : [`${url}: ${String(status)}, ${type}`]
    }),
  )
  const broken = answers.flat()
  return broken.length > 0 ? ['failed', broken.join('; ')] : ['ok', `${String(pictures.size)} arrive`]
}

function checkHeaders({ home: { headers }, stack }: Context): Verdict {
  if (stack.headers === false) return ['skipped', 'выключены: stack.headers: false']
  const policy = headers.get('content-security-policy') ?? ''
  const missing = ['x-content-type-options', 'referrer-policy', 'strict-transport-security'].filter(
    (name) => !headers.has(name),
  )
  if (!policy.includes('frame-ancestors') && !headers.has('x-frame-options')) missing.push('frame-ancestors')
  if (missing.length > 0) return ['failed', `нет ${missing.join(', ')}`]
  /* The project may override the other values anywhere, but this list it named itself. */
  const ancestors = stack.headers?.frameAncestors?.join(' ')
  if (ancestors !== undefined && !policy.includes(`frame-ancestors ${ancestors}`)) {
    return ['failed', `во фрейм пускают не тех, кого назвал проект (${ancestors}): ${policy}`]
  }
  return ['ok', 'на месте']
}

async function checkSearch({ stack: { search }, get }: Context): Promise<Verdict> {
  if (search === undefined) return ['skipped', 'проект не сказал, виден ли он поисковикам: stack.search']
  const open: readonly string[] = search === true ? ['/'] : search || []
  const paths = [...new Set(['/', ...open])]
  const answers = await Promise.all(paths.map((path) => get(path)))
  const wrong = paths.flatMap((path, index) => {
    const isHidden = answers[index]?.headers.get('x-robots-tag')?.includes('noindex') === true
    if (isHidden !== open.includes(path)) return []
    return [`${path} ${isHidden ? 'закрыта, а должна быть видна' : 'видна, а должна быть закрыта'}`]
  })
  if (wrong.length > 0) return ['failed', wrong.join('; ')]
  return ['ok', open.length === 0 ? 'сайт закрыт' : `видны ${open.join(', ')}`]
}

/** Whether the right build answers and whether there is only one. */
function checkBuild(
  { build, release }: BuildFacts,
  { sentry }: ModuleOptions,
  builds: ReadonlySet<string>,
  expected?: string,
): Verdict {
  if (builds.size > 1) return ['failed', `отвечают сразу ${String(builds.size)}: ${[...builds].join(', ')}`]
  const names = [build, release].filter((name) => name !== undefined)
  const said = names.join(', выпуск ') || 'себя не называет'
  if (expected === undefined) return ['skipped', `--build не задан; отвечает ${said}`]
  if (names.some((name) => name.startsWith(expected))) return ['ok', said]
  /* The page names its commit only to the Sentry of the browser. A number of a build has a dash, or it is too short to tell. */
  if ((sentry === false || sentry.client === false) && /^[\da-f]+$/u.test(expected)) {
    return ['skipped', `сайт без браузерного Sentry своего коммита не называет; отвечает ${said}`]
  }
  return ['failed', `ждали ${expected}, отвечает ${said}`]
}

/** `root` is the project root; `args` are as on the command line. A silent site or a wrong command call throws. */
export async function checkLive(root: string, args: readonly string[]): Promise<LiveResult> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      build: { type: 'string' },
      closed: { type: 'string' },
      'sign-in': { type: 'string', default: 'code' },
      'unknown-email': { type: 'string' },
    },
  })
  const origin = siteAddress(positionals[0])
  const { build: expected, closed, 'sign-in': signInWay, 'unknown-email': unknownEmail } = values
  if (expected !== undefined && expected.length < 7) throw new Error(`--build ${expected}: нужно хотя бы семь знаков`)
  if (closed?.startsWith('/') === false) throw new Error(`--closed ${closed}: нужен путь, например /api/orders`)
  if (!isSignInWay(signInWay)) throw new Error(`--sign-in ${signInWay}: допустимо code или password`)
  if (signInWay === 'password' && unknownEmail !== undefined) {
    throw new Error('--unknown-email is about sign-in by code: with --sign-in password a stranger is never told apart')
  }
  const signInAnswers =
    signInWay === 'password'
      ? [SIGN_IN_ANSWERS.allow]
      : Object.entries(SIGN_IN_ANSWERS).flatMap(([way, answer]) =>
          unknownEmail === undefined || unknownEmail === way ? [answer] : [],
        )
  if (signInAnswers.length === 0) {
    throw new Error(`--unknown-email ${unknownEmail ?? ''}: допустимо refuse или allow, как в portal()`)
  }
  if (!existsSync(resolve(root, 'nuxt.config.ts'))) throw new Error('нет nuxt.config.ts: запускайте из корня проекта')

  const [home, options] = await Promise.all([
    askHome(origin),
    loadNuxtConfig({ cwd: resolve(root), envName: 'production' }),
  ])
  const { dependencies = {} }: { dependencies?: Record<string, string> } = JSON.parse(
    readFileSync(resolve(root, 'package.json'), 'utf8'),
  )
  const facts = await siteFacts(origin, home)
  const builds = new Set<string>()
  const context: Context = {
    origin,
    home,
    stack: Reflect.get(options, 'stack'),
    hasScripts: options.features.noScripts === false,
    hasBetterAuth: 'better-auth' in dependencies,
    closed,
    signInWay,
    signInAnswers,
    async get(path, question) {
      const answer = await ask(origin + path, question)
      const { build } = readFacts(answer)
      if (build !== undefined) builds.add(build)
      return answer
    },
  }

  const assets = checkAssets(context)
  const drawn = Object.entries(context.stack.openPages ?? {}).flatMap(([address, kind]) =>
    kind === 'form' ? [address] : [],
  )
  const planned: Record<string, Verdict | Promise<Verdict>> = {
    готовность: checkReadiness(context),
    главная: home.status === 200 ? ['ok', '200'] : ['failed', brief(home)],
    'входной файл': assets.then(({ entry }) => entry),
    чанк: assets.then(({ chunk }) => chunk),
    'неизвестный чанк': checkUnknownChunk(context),
    'закрытая ручка': checkClosedHandler(context),
    'закрытое у Better Auth': checkClosedAuth(context),
    'форма входа': checkSignIn(context),
    ...(drawn.length > 0 && { 'drawn form': checkDrawnForms(origin, drawn) }),
    pictures: checkPictures(context, [...drawn, ...(Array.isArray(context.stack.search) ? context.stack.search : [])]),
    'туннель Sentry': checkTunnel(context),
    'защитные заголовки': checkHeaders(context),
    поисковики: checkSearch(context),
  }
  const checks = await Promise.all(
    Object.entries(planned).map(async ([name, verdict]): Promise<LiveCheck> => {
      try {
        const [state, detail] = await verdict
        return { name, state, detail }
      } catch (error) {
        return { name, state: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
    }),
  )
  /* Last: how many builds are answering is seen from all the answers. */
  const [state, detail] = checkBuild(facts, context.stack, builds, expected)
  checks.push({ name: 'сборка', state, detail })
  const isBroken = checks.some((check) => check.state === 'failed')
  return { verdict: isBroken ? 'failed' : 'passed', live: { address: origin, ...facts }, checks }
}

const EXIT_CODES = { passed: 0, failed: 1, unknown: 2 } as const
const MARKS = { ok: '✓', failed: '✗', skipped: '–' } as const

export async function main(args: readonly string[]): Promise<void> {
  /* The robot would take the previous result for the current one. */
  rmSync(DIRECTORY, { recursive: true, force: true })
  const startedAt = performance.now()
  const result = await checkLive('.', args).catch((error: unknown): LiveResult => ({
    verdict: 'unknown',
    problem: error instanceof Error ? error.message : String(error),
    checks: [],
  }))
  writeResult(DIRECTORY, result)

  for (const { name, state, detail } of result.checks) console.log(`${MARKS[state]} ${name}: ${detail}`)
  const [failed, skipped] = (['failed', 'skipped'] as const).map((state) =>
    String(result.checks.filter((check) => check.state === state).length),
  )
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
  if (result.verdict === 'unknown') console.error(`проверить не вышло: ${result.problem ?? ''}`)
  else
    console.log(`проверок ${String(result.checks.length)}, сломано ${failed!}, пропущено ${skipped!}, за ${seconds} с`)
  process.exitCode = EXIT_CODES[result.verdict]
}
