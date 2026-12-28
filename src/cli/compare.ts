/* WILL A VISITOR GET ANYTHING DIFFERENT FROM THE NEW BUILD. Everything that reaches them is compared:
   status code, headers, page text and browser files. HTML alone is not enough: `X-Robots-Tag` removes a
   site from search without changing a byte of the page, and a portal behind sign-in has one page for all
   addresses, so what is new shows only in the files.

   "Could not compare" is a separate answer: a silent site must not pass for an identical one. Requests are
   GET only and only for what is open to a guest. */

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { extname, resolve } from 'node:path'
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

/* Placeholder for the build number in paths and text: each side has its own. */
const BUILD = '<сборка>'
/* Every site has these, or none does: people and search engines also see the response to an unknown address. */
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

/* Set and changed by the gateway, compression and the clock. Everything else is ours. */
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

/* A file whose name returns to that of a former build comes from the bucket of old chunks, which names no charset.
 * The browser reads scripts and styles of a UTF-8 page as UTF-8 anyway. */
const headerOf = (path: string, name: string, value: string): string =>
  name === 'content-type' && path.startsWith('/_nuxt/') ? value.replace(/; ?charset=utf-8$/iu, '') : value

/* What pages of two builds of the same code are bound to differ in: the release (without it the early report
 * has no such field at all), the package version, the build time. */
const EXPECTED: readonly [RegExp, string][] = [
  [/(?<="sentry-early-beacon">[^<]*)"release":"[^"]*",/gu, ''],
  [/(?<=\bsentry:\{[^}]*\brelease:")[^"]*/gu, ''],
  [/(?<="nuxt-stack\.early-beacon","version":")[^"]*/gu, ''],
  [/(?<="prerenderedAt":[^<]*,)1\d{12}(?=[,\]])/gu, '0'],
  [/(?<="timestamp":)1\d{12}\b/gu, '0'],
  /* The Sentry plugin that uploads maps inside the build takes this line off afterwards, the deferred upload leaves it.
   * The same number stands in the code of the chunk, and there it is compared. */
  [/\n\/\/# debugId=[\da-f-]{36}$/gu, ''],
]

/* What Vue leaves for itself where an element may come: nobody sees it, nor the space before it. */
const VUE_MARKS = /\s*<!--[[\]]?-->/gu
/* The mark of a component's own styles. It is made of the source, so any edit of the component changes it, together with the styles. */
const STYLE_MARKS = /(?<= data-v-)[\da-f]{8}(?=[\s=>])/gu

/* A file link in a page, style or script: a path from the root or from the file itself, and for Vite's
 * workers and images a bare name. */
const FILE_LINK =
  /(?<=["'`(\s,=])(?:\.{1,2})?\/[^"'`()\s\\<>,?#]+\.[a-z][\da-z]{1,10}(?=["'`)\s,?#])|(?<=\bnew URL\(["'`])[\w@.-]+\.[a-z][\da-z]{1,10}(?=["'`])/giu
/* What the package puts into every page itself, under a name. */
const OWN_SCRIPTS = /(?<=<script data-nuxt-stack="(?<name>[\w-]+)">)[^]*?(?=<\/script>)/gu
/* What the browser may fetch ahead: files of the build, which are compared as files. How many they are is a matter of speed, not of the page. */
const AHEAD = /<link\b(?=[^>]*\brel="?(?:modulepreload|prefetch|preload)\b)(?=[^>]*\bhref="?\/_nuxt\/)[^>]*>/giu
const STYLES = /<link\b[^>]*\brel="?stylesheet\b[^>]*>|<style\b[^>]*>[^]*?<\/style>/giu

export type ChangeKind =
  | 'status'
  | 'header'
  | 'page'
  /** The code of a script of the package inside the page: no word and no element of the page itself. */
  | 'script'
  /** Files of the build the browser is told to fetch ahead: more, fewer or others. */
  | 'ahead'
  /** The same styles in a different order: among equal rules a different one wins. */
  | 'styles'
  | 'file-new'
  | 'file-gone'
  | 'file-changed'
  /** Different content under the previous name, while the browser keeps the file without revalidating. Worse
   * than a new name: the old one ends up on top of the new one. */
  | 'file-overwritten'

export interface Change {
  kind: ChangeKind
  /** What became different, in words. */
  text: string
  paths: string[]
}

export interface CompareResult {
  /** `same` — exit code 0, `changed` — 1, `unknown` — 2, `unbuilt` (no build of the current sources) — 3. */
  verdict: 'same' | 'changed' | 'unknown' | 'unbuilt'
  /** Why the comparison failed; for `unknown` and `unbuilt`. */
  problem?: string
  live?: { address: string } & BuildFacts
  next?: { address: string } & BuildFacts
  /** Package versions after the production one, up to and including this one. No field: the page did not name its version. */
  versions?: string[]
  changes: Change[]
  /** How much was compared. */
  pages: number
  files: number
}

interface Side {
  address: string
  /** Where requests go: a locally available build has its own port. */
  url: string
  headers: Record<string, string>
  facts: BuildFacts
  /** Where the browser gets the build files from; empty means from the site itself. */
  cdn: string
  /** Builds that identified themselves in responses. */
  builds: Set<string>
  /** Whether the scripts carry the markers Sentry uses to find the source map: one value per script. */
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

/** A site that is already running. */
function runningSite(text: string): Target {
  const address = siteAddress(text)
  return { address, url: address, files: [], stop: () => undefined }
}

/** Pages that the site itself named to search engines. */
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

/** The page without the names of build files the other side does not have. Each is reported once as a file, while an edit behind the
 * sign-in renames the entry and with it would change every page. What both sides name stays: its order may matter. */
const withoutNewNames = (html: string, links: readonly string[], others: readonly string[]): string =>
  links
    .filter((link) => link.startsWith('/_nuxt/') && !others.includes(link))
    .reduce((text, link) => text.replaceAll(link, `/_nuxt/<файл>${extname(link)}`), html)

const styleMarksIn = (html: string): Set<string> => new Set(Array.from(html.matchAll(STYLE_MARKS), ([mark]) => mark))

/** The page as a person gets it; `others`: the marks of the other side. A component both sides have the same keeps its mark. */
const asSeen = (html: string, others: ReadonlySet<string>): string =>
  html.replaceAll(VUE_MARKS, '').replaceAll(STYLE_MARKS, (mark) => (others.has(mark) ? mark : '<стили>'))

const quoted = (text: string): string => {
  const words = text.replaceAll(/\s+/gu, ' ')
  return `«${words.length > 200 ? `${words.slice(0, 200)}…` : words}»`
}

/** The place where the texts diverge: the identical beginning and end are cut off. */
function difference(was: string, now: string): string {
  const shortest = Math.min(was.length, now.length)
  let start = 0
  while (start < shortest && was[start] === now[start]) start += 1
  let end = 0
  while (end < shortest - start && was.at(-1 - end) === now.at(-1 - end)) end += 1
  return [was, now].map((text) => quoted(text.slice(Math.max(0, start - 40), text.length - end + 20))).join(' → ')
}

/* Pages of one portal differ in a few places; where nearly everything is another, the first and the last place say enough. */
const MAX_CELLS = 4_000_000

/** Every place where two pages diverge, by elements: a second difference must not hide behind the first. */
function differences(was: string, now: string): string[] {
  const [a, b] = [was.split(/(?=<)/u), now.split(/(?=<)/u)]
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end += 1
  const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)]
  const width = right.length + 1
  if ((left.length + 1) * width > MAX_CELLS) return [difference(was, now)]
  /* The longest common subsequence of what is left between the equal ends. */
  const common = new Uint32Array((left.length + 1) * width)
  for (let y = left.length - 1; y >= 0; y -= 1) {
    for (let x = right.length - 1; x >= 0; x -= 1) {
      common[y * width + x] =
        left[y] === right[x]
          ? common[(y + 1) * width + x + 1]! + 1
          : Math.max(common[(y + 1) * width + x]!, common[y * width + x + 1]!)
    }
  }
  const found: string[] = []
  let [y, x, gone, come] = [0, 0, '', '']
  const close = (): void => {
    if (gone !== '' || come !== '') found.push(difference(gone, come))
    gone = ''
    come = ''
  }
  while (y < left.length || x < right.length) {
    if (y < left.length && x < right.length && left[y] === right[x]) {
      close()
      y += 1
      x += 1
    } else if (x === right.length || (y < left.length && common[(y + 1) * width + x]! >= common[y * width + x + 1]!)) {
      gone += left[y]!
      y += 1
    } else {
      come += right[x]!
      x += 1
    }
  }
  close()
  return found
}

const orderOf = (styles: readonly string[]): string =>
  styles.map((tag) => /\bhref="?(?<href>[^\s">]+)/u.exec(tag)?.groups?.href ?? tag.slice(0, 60)).join(' ')

/** What changed in the page text. Style order is reported separately: it is hard to spot by eye in the text,
 * yet it decides conflicts between equal rules. */
function pageChanges(was: string, now: string): [ChangeKind, string][] {
  const changes: [ChangeKind, string][] = []
  const nextScripts = new Map(Array.from(now.matchAll(OWN_SCRIPTS), ({ groups, 0: code }) => [groups?.name, code]))
  for (const { groups, 0: code } of was.matchAll(OWN_SCRIPTS)) {
    const next = nextScripts.get(groups?.name)
    if (next !== undefined && next !== code) {
      changes.push(['script', `скрипт пакета ${groups?.name ?? ''}: ${difference(code, next)}`])
    }
  }
  /* A script that has come, gone or moved is still seen: its tag stays. */
  let [rest, nextRest] = [was.replaceAll(OWN_SCRIPTS, ''), now.replaceAll(OWN_SCRIPTS, '')]
  const [ahead, nextAhead] = [rest.match(AHEAD) ?? [], nextRest.match(AHEAD) ?? []]
  if (ahead.toSorted().join('') !== nextAhead.toSorted().join('')) {
    changes.push(['ahead', `файлов сборки, которые браузер берёт заранее: ${ahead.length} → ${nextAhead.length}`])
  }
  ;[rest, nextRest] = [rest.replaceAll(AHEAD, ''), nextRest.replaceAll(AHEAD, '')]
  const [before, after] = [rest.match(STYLES) ?? [], nextRest.match(STYLES) ?? []]
  if (before.join('') !== after.join('') && before.toSorted().join('') === after.toSorted().join('')) {
    changes.push(['styles', `порядок стилей: ${difference(orderOf(before), orderOf(after))}`])
    ;[rest, nextRest] = [rest.replaceAll(STYLES, ''), nextRest.replaceAll(STYLES, '')]
  }
  return [...changes, ...differences(rest, nextRest).map((text): [ChangeKind, string] => ['page', `текст: ${text}`])]
}

/** Crawls both sides, starting from the named paths and then following file links. */
async function compareSides(
  live: Side,
  next: Side,
  start: readonly string[],
): Promise<Pick<CompareResult, 'changes' | 'pages' | 'files'>> {
  /* The site and CDN addresses are known to the rollout, not the build: the one started here does not have them.
   * Longer ones go first: one can be the beginning of another. */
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
      const before = headerOf(path, name, plain(was.get(name) ?? 'нет', live))
      const after = headerOf(path, name, plain(now.get(name) ?? 'нет', next))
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
    /* In the order of paths, not of responses: two runs produce the same report. */
    for (const path of paths) {
      const [was, now] = visits.get(path) ?? []
      if (was === undefined || now === undefined) continue
      if (was.answer.status >= 500) {
        throw new Error(`${live.address}${path} отвечает кодом ${String(was.answer.status)}`)
      }
      const isSame = was.answer.body.equals(now.answer.body)
      const before = was.isText ? plain(was.answer.body.toString(), live) : ''
      const after = now.isText && !isSame ? plain(now.answer.body.toString(), next) : before
      const links = linksIn(before, path)
      const nextLinks = isSame ? links : linksIn(after, path)
      for (const link of new Set([...links, ...nextLinks])) {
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
      /* The manifest name contains the build number: it never has a previous name. */
      if (was.isFile && maxAge(was.answer.headers) > DAY_SECONDS && !path.includes(BUILD)) {
        add(
          path,
          'file-overwritten',
          'под прежним именем другое содержимое: браузер хранит файл не переспрашивая, и у вернувшегося человека старый ляжет поверх новых',
        )
      } else if (!was.isText || !now.isText) add(path, 'file-changed', 'другое содержимое')
      else if (was.isFile) add(path, 'file-changed', `другое содержимое: ${difference(before, after)}`)
      else {
        const text = withoutNewNames(asSeen(before, styleMarksIn(after)), links, nextLinks)
        const nextText = withoutNewNames(asSeen(after, styleMarksIn(before)), nextLinks, links)
        if (text !== nextText) for (const change of pageChanges(text, nextText)) add(path, ...change)
      }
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

/* Versions come from the installed package's changelog. A package put there by hand may have no changelog. */
function versionsBetween(from: string | undefined, to: string | undefined): string[] | undefined {
  const changelog = new URL('../../CHANGELOG.md', import.meta.url)
  if (from === undefined || to === undefined || !existsSync(changelog)) return undefined
  const headings = readFileSync(changelog, 'utf8').matchAll(/^## (?<version>\d+\.\d+\.\d+)$/gmu)
  return Array.from(headings, ({ groups }) => groups?.version ?? '')
    .filter((version) => compareVersions(version, from) > 0 && compareVersions(version, to) <= 0)
    .toSorted(compareVersions)
}

/** `root` is the project root; `args` are as on the command line. Throws if the comparison fails. */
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
    /* The local server gets the request as the gateway would pass it: otherwise some projects would redirect it to their main address. */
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
  /* The robot would take the previous result for the current one. */
  rmSync(DIRECTORY, { recursive: true, force: true })
  const startedAt = performance.now()
  const result = await compare('.', args).catch((error: unknown): CompareResult => {
    /* The end of the server's log is for a person; `problem` is one line for a program. */
    if (error instanceof Error && typeof error.cause === 'string') console.error(error.cause)
    return {
      verdict: error instanceof NotBuiltError ? 'unbuilt' : 'unknown',
      problem: error instanceof Error ? error.message : String(error),
      changes: [],
      pages: 0,
      files: 0,
    }
  })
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
