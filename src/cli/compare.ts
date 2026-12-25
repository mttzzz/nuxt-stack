/* ПОЛУЧИТ ЛИ ПОСЕТИТЕЛЬ ОТ НОВОЙ СБОРКИ ЧТО-НИБУДЬ ДРУГОЕ. Сверяется всё, что до него доходит: код ответа, заголовки, текст страниц и файлы
   браузера. Одного HTML мало: `X-Robots-Tag` убирает сайт из поиска, не меняя в странице ни байта, а у портала за входом страница одна на все
   адреса, и новое видно только по файлам.

   «Сверить не вышло» — отдельный ответ: молчащий сайт не должен сойти за одинаковый. Запросы — только GET и только открытое гостю. */

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { loadNuxtConfig } from '@nuxt/kit'

import { SIGN_IN_PATH } from '../access/sign-in-page.ts'
import { LOCAL_HOSTS } from '../sentry/local-hosts.ts'
import { forEachPooled } from '../storage/pooled.ts'
import { BUILD_HEADER } from '../version/watch.ts'
import { compareVersions } from './deps-freshness.ts'
import { NotBuiltError, startOutput, type Target } from './output-server.ts'
import { type Answer, ask, askHome, type BuildFacts, maxAge, siteAddress, siteFacts, writeResult } from './site.ts'

const DIRECTORY = '.tmp/compare'
const REQUESTS_AT_ONCE = 16
const DAY_SECONDS = 86_400

/* Место номера сборки в пути и в тексте: у каждой стороны он свой. */
const BUILD = '<сборка>'
/* Есть у каждого сайта — или нет ни у кого: ответ на неизвестный адрес тоже видят люди и поисковики. */
const COMMON_PATHS = [
  '/',
  SIGN_IN_PATH,
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/_nuxt/builds/latest.json',
  `/_nuxt/builds/meta/${BUILD}.json`,
  '/no-such-page',
  '/no-such-file.png',
  '/_nuxt/no-such-chunk.js',
  '/api/no-such-handler',
]

/* Ставят и меняют шлюз, сжатие и часы. Всё остальное — наше. */
const FOREIGN_HEADERS = new Set([
  'accept-ranges',
  'age',
  'alt-svc',
  'connection',
  'content-encoding',
  'content-length',
  'date',
  'etag',
  'keep-alive',
  'last-modified',
  'server',
  'transfer-encoding',
  'vary',
  'via',
  'x-envoy-upstream-service-time',
  'x-request-id',
])

/* Чем страницы двух сборок одного кода обязаны отличаться: выпуск (без него поля в раннем отчёте нет вовсе), версия пакета, время сборки. */
const EXPECTED: readonly [RegExp, string][] = [
  [/(?<="sentry-early-beacon">[^<]*)"release":"[^"]*",/gu, ''],
  [/(?<=\bsentry:\{[^}]*\brelease:")[^"]*/gu, ''],
  [/(?<="nuxt-stack\.early-beacon","version":")[^"]*/gu, ''],
  [/(?<="prerenderedAt":[^<]*,)1\d{12}(?=[,\]])/gu, '0'],
  [/(?<="timestamp":)1\d{12}\b/gu, '0'],
]

/* Ссылка на файл в странице, стиле или скрипте: путь от корня или от самого файла, а у воркеров и картинок Vite — голое имя. */
const FILE_LINK =
  /(?<=["'`(\s,=])(?:\.{1,2})?\/[^"'`()\s\\<>,?#]+\.[a-z][\da-z]{1,10}(?=["'`)\s,?#])|(?<=\bnew URL\(["'`])[\w@.-]+\.[a-z][\da-z]{1,10}(?=["'`])/giu
const STYLES = /<link\b[^>]*\brel="?stylesheet\b[^>]*>|<style\b[^>]*>[^]*?<\/style>/giu

export type ChangeKind =
  | 'status'
  | 'header'
  | 'page'
  /** Те же стили в другом порядке: из равных правил побеждает другое. */
  | 'styles'
  | 'file-new'
  | 'file-gone'
  | 'file-changed'
  /** Под прежним именем другое содержимое, а браузер хранит файл не переспрашивая. Хуже нового имени: старое ложится поверх нового. */
  | 'file-overwritten'

export interface Change {
  kind: ChangeKind
  /** Что стало другим, словами. */
  text: string
  paths: string[]
}

export interface CompareResult {
  /** `same` — код выхода 0, `changed` — 1, `unknown` — 2, `unbuilt` (нет сборки нынешних исходников) — 3. */
  verdict: 'same' | 'changed' | 'unknown' | 'unbuilt'
  /** Почему сверить не вышло; у `unknown` и `unbuilt`. */
  problem?: string
  live?: { address: string } & BuildFacts
  next?: { address: string } & BuildFacts
  /** Версии пакета после боевой и до этой включительно. Нет поля — страница своей версии не назвала. */
  versions?: string[]
  changes: Change[]
  /** Сколько сверено. */
  pages: number
  files: number
}

interface Side {
  address: string
  /** Куда идут запросы: у сборки под рукой — свой порт. */
  url: string
  headers: Record<string, string>
  facts: BuildFacts
  /** Откуда браузер берёт файлы сборки; пусто — с самого сайта. */
  cdn: string
  /** Сборки, которые назвались в ответах. */
  builds: Set<string>
  /** Есть ли в скриптах метки, по которым Sentry находит карту: у каждого скрипта. */
  marks: Set<boolean>
}

interface Visit {
  answer: Answer
  isFile: boolean
  isText: boolean
}

async function openSide(address: string, url: string, headers: Record<string, string> = {}): Promise<Side> {
  const home = await askHome(url, headers)
  if (home.status >= 400) throw new Error(`${address}: главная отвечает кодом ${String(home.status)}`)
  const cdn = /\bcdnURL:"(?<value>[^"]+)"/u.exec(home.body.toString())?.groups?.value ?? ''
  const facts = await siteFacts(url, home, headers)
  return { address, url, headers, facts, cdn, builds: new Set(), marks: new Set() }
}

/** Сайт, который уже работает. */
function runningSite(text: string): Target {
  const address = siteAddress(text)
  return { address, url: address, files: [], stop: () => undefined }
}

/** Страницы, которые сайт сам назвал поисковикам. */
async function namedPages({ url, headers }: Side): Promise<string[]> {
  const [robots, sitemap] = await Promise.all([
    ask(`${url}/robots.txt`, { headers }),
    ask(`${url}/sitemap.xml`, { headers }),
  ])
  const allowed = robots.body.toString().matchAll(/^allow:\s*(?<path>\/[^\s$*]*[^\s$*/])\s*$/gimu)
  const mapped = sitemap.body.toString().matchAll(/<loc>\s*(?<address>[^\s<]+)/gu)
  return [
    ...Array.from(allowed, ({ groups }) => groups?.path ?? '/'),
    ...Array.from(mapped, ({ groups }) => URL.parse(groups?.address ?? '')?.pathname ?? '/'),
  ]
}

/** Former addresses, which nothing on the site names: people come to them from a search, a letter or a neighbour's page. */
async function redirects(root: string): Promise<string[]> {
  const { routeRules, nitro } = await loadNuxtConfig({ cwd: resolve(root), envName: 'production' })
  return Object.entries({ ...nitro.routeRules, ...routeRules }).flatMap(([pattern, rule]) =>
    rule.redirect === undefined ? [] : [pattern.replaceAll(/\*\*?|:\w+/gu, 'check')],
  )
}

const linksIn = (text: string, path: string): string[] =>
  Array.from(text.matchAll(FILE_LINK), ([link]) => URL.parse(link, `http://site${path}`)).flatMap((url) =>
    url?.host === 'site' && !url.pathname.startsWith('/api/') ? [url.pathname] : [],
  )

/** Место, где тексты расходятся: одинаковые начало и конец отрезаны. */
function difference(was: string, now: string): string {
  const shortest = Math.min(was.length, now.length)
  let start = 0
  while (start < shortest && was[start] === now[start]) start += 1
  let end = 0
  while (end < shortest - start && was.at(-1 - end) === now.at(-1 - end)) end += 1
  const pieces = [was, now].map((text) => {
    const piece = text.slice(Math.max(0, start - 40), text.length - end + 20).replaceAll(/\s+/gu, ' ')
    return `«${piece.length > 200 ? `${piece.slice(0, 200)}…` : piece}»`
  })
  return pieces.join(' → ')
}

const orderOf = (styles: readonly string[]): string =>
  styles.map((tag) => /\bhref="?(?<href>[^\s">]+)/u.exec(tag)?.groups?.href ?? tag.slice(0, 60)).join(' ')

/** Что изменилось в тексте страницы. О порядке стилей — отдельно: глазами в тексте его не заметить, а спор равных правил решает он. */
function pageChanges(was: string, now: string): [ChangeKind, string][] {
  const [before, after] = [was.match(STYLES) ?? [], now.match(STYLES) ?? []]
  const isReordered = before.join('') !== after.join('') && before.toSorted().join('') === after.toSorted().join('')
  if (!isReordered) return [['page', `текст: ${difference(was, now)}`]]
  const [rest, nextRest] = [was.replaceAll(STYLES, ''), now.replaceAll(STYLES, '')]
  return [
    ['styles', `порядок стилей: ${difference(orderOf(before), orderOf(after))}`],
    ...(rest === nextRest ? [] : pageChanges(rest, nextRest)),
  ]
}

/** Обходит обе стороны, от названных путей и дальше по ссылкам на файлы. */
async function compareSides(
  live: Side,
  next: Side,
  start: readonly string[],
): Promise<Pick<CompareResult, 'changes' | 'pages' | 'files'>> {
  /* Адреса сайта и CDN знает выкатка, а не сборка: у запущенной здесь их нет. Длинные раньше: один бывает началом другого. */
  const deployed = next.cdn === '' ? live.cdn : ''
  const addresses = [deployed.replace(/\/$/u, ''), live.address, live.url, next.address, next.url]
    .filter((address) => address !== '')
    .toSorted((a, b) => b.length - a.length)
  function plain(text: string, { facts }: Side): string {
    let result = text.replaceAll(`cdnURL:"${deployed}"`, 'cdnURL:""')
    if (facts.build !== undefined) result = result.replaceAll(facts.build, BUILD)
    for (const address of addresses) result = result.replaceAll(address, '')
    for (const [pattern, replacement] of EXPECTED) result = result.replaceAll(pattern, replacement)
    return result
  }

  const changes = new Map<string, Change>()
  function add(path: string, kind: ChangeKind, text: string): void {
    const change = changes.get(text) ?? { kind, text, paths: [] }
    change.paths.push(path)
    changes.set(text, change)
  }

  async function visit(side: Side, path: string): Promise<Visit> {
    const answer = await ask(side.url + path.replace(BUILD, side.facts.build ?? ''), { headers: side.headers })
    const build = answer.headers.get(BUILD_HEADER)
    if (build !== null) side.builds.add(build)
    const type = answer.headers.get('content-type') ?? ''
    if (type.includes('javascript')) side.marks.add(answer.body.includes('_sentryDebugIds'))
    return {
      answer,
      isFile: answer.status === 200 && !type.startsWith('text/html'),
      isText: /^text\/|json|xml|javascript/u.test(type),
    }
  }

  function compareHeaders(path: string, was: Headers, now: Headers): void {
    for (const name of new Set([...was.keys(), ...now.keys()])) {
      if (FOREIGN_HEADERS.has(name)) continue
      const before = plain(was.get(name) ?? 'нет', live)
      const after = plain(now.get(name) ?? 'нет', next)
      if (before !== after) add(path, 'header', `${name}: ${before} → ${after}`)
    }
  }

  const counts = { pages: 0, files: 0 }
  const seen = new Set(start)
  async function walk(paths: readonly string[]): Promise<void> {
    const visits = new Map<string, Visit[]>()
    await forEachPooled(paths, REQUESTS_AT_ONCE, async (path) => {
      visits.set(path, await Promise.all([visit(live, path), visit(next, path)]))
    })
    const found: string[] = []
    /* По порядку путей, а не ответов: у двух прогонов отчёт одинаковый. */
    for (const path of paths) {
      const [was, now] = visits.get(path) ?? []
      if (was === undefined || now === undefined) continue
      if (was.answer.status >= 500) {
        throw new Error(`${live.address}${path} отвечает кодом ${String(was.answer.status)}`)
      }
      const isSame = was.answer.body.equals(now.answer.body)
      const before = was.isText ? plain(was.answer.body.toString(), live) : ''
      const after = now.isText && !isSame ? plain(now.answer.body.toString(), next) : before
      for (const link of new Set([...linksIn(before, path), ...(isSame ? [] : linksIn(after, path))])) {
        if (!seen.has(link)) found.push(link)
        seen.add(link)
      }

      counts[was.isFile || now.isFile ? 'files' : 'pages'] += 1
      if (was.isFile !== now.isFile) {
        if (now.isFile) add(path, 'file-new', 'новый файл')
        else add(path, 'file-gone', 'файла больше нет')
        continue
      }
      if (was.answer.status !== now.answer.status) {
        add(path, 'status', `код ${String(was.answer.status)} → ${String(now.answer.status)}`)
      }
      compareHeaders(path, was.answer.headers, now.answer.headers)
      if (isSame || (was.isText && now.isText && before === after)) continue
      /* В имени манифеста стоит номер сборки: прежнего имени у него не бывает. */
      if (was.isFile && maxAge(was.answer.headers) > DAY_SECONDS && !path.includes(BUILD)) {
        add(
          path,
          'file-overwritten',
          'под прежним именем другое содержимое: браузер хранит файл не переспрашивая, и у вернувшегося человека старый ляжет поверх новых',
        )
      } else if (!was.isText || !now.isText) add(path, 'file-changed', 'другое содержимое')
      else if (was.isFile) add(path, 'file-changed', `другое содержимое: ${difference(before, after)}`)
      else for (const change of pageChanges(before, after)) add(path, ...change)
    }
    if (found.length > 0) await walk(found)
  }
  await walk(start)

  if (live.builds.size > 1) {
    throw new Error(`${live.address}: отвечают сразу ${String(live.builds.size)} сборки, идёт выкатка`)
  }
  if (live.marks.size > 0 && next.marks.size > 0 && live.marks.has(true) !== next.marks.has(true)) {
    throw new Error(
      'сборки сделаны по-разному: метки Sentry есть в скриптах только одной. Соберите, как выкатка: docs/release.md',
    )
  }
  return { changes: [...changes.values()], ...counts }
}

/* Версии — из журнала установленного пакета. У пакета, положенного руками, журнала может не быть. */
function versionsBetween(from: string | undefined, to: string | undefined): string[] | undefined {
  const changelog = new URL('../../CHANGELOG.md', import.meta.url)
  if (from === undefined || to === undefined || !existsSync(changelog)) return undefined
  const headings = readFileSync(changelog, 'utf8').matchAll(/^## (?<version>\d+\.\d+\.\d+)$/gmu)
  return Array.from(headings, ({ groups }) => groups?.version ?? '')
    .filter((version) => compareVersions(version, from) > 0 && compareVersions(version, to) <= 0)
    .toSorted(compareVersions)
}

/** `root` — корень проекта; `args` — как в командной строке. Не вышло сверить — исключение. */
export async function compare(root: string, args: readonly string[]): Promise<CompareResult> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { with: { type: 'string' } },
  })
  const [site, ...extra] = positionals
  const address = siteAddress(site)
  const wrong = extra.find((path) => !path.startsWith('/'))
  if (wrong !== undefined) throw new Error(`«${wrong}» — после адреса сайта идут пути: /about`)

  const target =
    values.with?.includes('://') === true
      ? runningSite(values.with)
      : await startOutput(root, values.with, resolve(root, DIRECTORY, 'server.log'))
  try {
    const { host, protocol } = new URL(address)
    /* Серверу под рукой запрос приходит таким, каким его передал бы шлюз: иначе часть проектов увела бы его на свой основной адрес. */
    const isNear = LOCAL_HOSTS.includes(new URL(target.url).hostname)
    const [live, next] = await Promise.all([
      openSide(address, address),
      openSide(target.address, target.url, isNear ? { host, 'x-forwarded-proto': protocol.slice(0, -1) } : {}),
    ])
    const named = await Promise.all([namedPages(live), namedPages(next), redirects(root)])
    const start = new Set([...COMMON_PATHS, ...extra, ...named.flat(), ...target.files])
    const found = await compareSides(live, next, [...start])
    const versions = versionsBetween(live.facts.stack, next.facts.stack)
    return {
      verdict: found.changes.length === 0 ? 'same' : 'changed',
      live: { address, ...live.facts },
      next: { address: target.address, ...next.facts },
      ...(versions && { versions }),
      ...found,
    }
  } finally {
    target.stop()
  }
}

const EXIT_CODES = { same: 0, changed: 1, unknown: 2, unbuilt: 3 } as const

export async function main(args: readonly string[]): Promise<void> {
  /* Прежний итог робот принял бы за нынешний. */
  rmSync(DIRECTORY, { recursive: true, force: true })
  const startedAt = performance.now()
  const result = await compare('.', args).catch((error: unknown): CompareResult => ({
    verdict: error instanceof NotBuiltError ? 'unbuilt' : 'unknown',
    problem: error instanceof Error ? error.message : String(error),
    changes: [],
    pages: 0,
    files: 0,
  }))
  writeResult(DIRECTORY, result)

  for (const side of [result.live, result.next]) {
    if (side !== undefined) console.log(`${side.address}: сборка ${side.build ?? '—'}, пакет ${side.stack ?? '—'}`)
  }
  for (const { text, paths } of result.changes) {
    const rest = paths.length > 5 ? ` и ещё ${String(paths.length - 5)}` : ''
    console.log(`✗ ${text}\n    ${paths.slice(0, 5).join(', ')}${rest}`)
  }
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
  const amount = `страниц ${String(result.pages)}, файлов ${String(result.files)}, за ${seconds} с`
  if (result.problem !== undefined) console.error(`сверить не вышло: ${result.problem}`)
  else if (result.verdict === 'same') console.log(`✓ посетитель получит то же самое: ${amount}`)
  else console.log(`посетитель получит другое, отличий ${String(result.changes.length)}: ${amount}`)
  process.exitCode = EXIT_CODES[result.verdict]
}
