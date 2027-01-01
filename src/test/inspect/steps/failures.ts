/* THE SERVER REFUSED OR IS SILENT, AND THE PAGE IS OPEN: the screen must say so in words. Minutes are skipped: page clock is fake. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding } from '../browser/api.ts'
import { steady } from '../keys.ts'
import { until } from '../wait.ts'
import type { Fault, InspectWindow } from '../window.ts'
import { type PageWords, wordsOf } from '../words.ts'
import { ofPage, ofRequest, readsOf } from './finding.ts'

/** Words meant for a developer. */
export const TECHNICAL =
  /\[(?:GET|POST|PUT|PATCH|DELETE)\]|Failed to fetch|\/api\/\S+|\bundefined\b|\[object |Internal Server Error|FetchError|Load failed/u

const MODES: readonly [how: Fault, name: string][] = [
  ['refuse', 'ответ 500'],
  ['drop', 'обрыв сети'],
  ['hang', 'сервер молчит'],
]
/** This many requests are failed one by one: beyond that a page has more of the same. */
const MAX_READS = 8
const MINUTE = { ticks: 16, tickMs: 4_000 }
/** The package's query client asks ten times: five attempts, and half a minute later five more. */
const FEW_READS = 12
/** Within this time the page responds to the clock moving: it has re-rendered or sent a request. */
const REACT_MS = 40

interface Minute {
  /** All new words, even those that only flashed by. */
  flashed: string
  /** New words that stayed on the screen. */
  now: string
  lines: string[]
}

/* Words may be brought by CSS alone, as on a loading screen, and the fake clock does not move animations: each goes as far as the clock went,
   its delay included. */
async function moveAnimations({ page }: InspectWindow, ms: number): Promise<void> {
  const move = page.evaluate((passed) => {
    for (const animation of document.getAnimations()) {
      /* A scroll-linked one is moved by scrolling, not by time. */
      if (animation.timeline !== document.timeline || animation.playState !== 'running') continue
      animation.currentTime = Number(animation.currentTime) + passed * animation.playbackRate
    }
  }, ms)
  /* The page has gone elsewhere meanwhile: the next one starts its own. */
  await move.catch((error: unknown) => {
    if (!String(error).includes('Execution context was destroyed')) throw error
  })
}

/** A minute with the page; `usual` is the lines it has anyway. */
async function minute(window: InspectWindow, usual: ReadonlySet<string>): Promise<Minute> {
  const said = new Set<string>()
  const read = async (): Promise<string[]> => {
    const lines = await window.call('lines')
    for (const line of lines) if (!usual.has(line)) said.add(line)
    return lines
  }
  /* Until the page has asked for data, it has nothing to say about it. */
  await until(() => readsOf(window).length > 0, 8_000)
  const isHanging = window.faults.reads?.how === 'hang'
  for (let tick = 0; tick < MINUTE.ticks; tick += 1) {
    await window.skip(MINUTE.tickMs)
    await moveAnimations(window, MINUTE.tickMs)
    await delay(REACT_MS)
    /* The page clock is fake, but the network is real: on a busy machine a response takes longer. */
    if (!isHanging) await until(window.isQuiet, 1_000)
    await read()
  }
  const lines = await read()
  return { flashed: [...said].join(' '), now: lines.filter((line) => !usual.has(line)).join(' '), lines }
}

/* The network dropped and came back, and the user returned to the tab. Query clients do not believe
   a return without a drop, so the events come from the browser itself. */
async function comeBack(window: InspectWindow): Promise<void> {
  const context = window.page.context()
  await context.setOffline(true)
  await context.setOffline(false)
  await window.call('comeBack')
}

const lostOf = (usual: ReadonlySet<string>, { lines }: Minute): string[] =>
  [...usual].filter((line) => !lines.includes(line))
const quoted = (lines: readonly string[]): string => lines.slice(0, 3).join(' / ').slice(0, 80)

/** What is wrong with the screen a minute after the failure. */
async function verdictOn(
  window: InspectWindow,
  { rule, where, usual, words }: { rule: string; where: string; usual: ReadonlySet<string>; words: PageWords },
): Promise<Finding[]> {
  const seen = await minute(window, usual)
  const technical = TECHNICAL.exec(`${seen.flashed} ${seen.now}`)?.[0]
  if (technical !== undefined) return [ofPage(`${rule}: технический текст`, where, technical.slice(0, 60))]
  const screen = seen.lines.join(' ')
  if (screen.length < 30 && !seen.lines.some((line) => usual.has(line))) {
    return [ofPage(`${rule}: пустой экран`, where, screen)]
  }
  /* Words about the failure next to «nothing found» do not take it back. */
  const lie = words.empty.exec(seen.now)?.[0]
  if (lie !== undefined) {
    let beside = words.failure.test(seen.flashed) ? ', а слова о сбое мелькнули и ушли' : ''
    if (words.failure.test(seen.now)) beside = ', и рядом слова о сбое'
    return [ofPage(`${rule}: выдан за пустоту`, where, `«${lie}»${beside}`)]
  }
  if (words.failure.test(seen.now)) return []
  const lost = lostOf(usual, seen)
  /* Nothing to lose means nothing to say: a creation form without its lookup list is intact. */
  if (lost.length === 0 || words.failure.test(seen.flashed)) return []
  const state = (await window.call('isLoading')) ? 'через минуту всё ещё грузится' : 'нового на экране ничего'
  return [ofPage(`${rule}: молчит`, where, `${state}; пропало: ${quoted(lost)}`)]
}

/** All of the page's reads fail in three ways, then one by one; then the connection returns, and then a refresh fails. */
export async function failures(window: InspectWindow, path: string): Promise<Finding[] | undefined> {
  const reads = readsOf(window)
  if (reads.length === 0) return undefined
  const found: Finding[] = []
  const usual = new Set(await window.call('lines'))
  /* Before anything fails: the app is there to name its language. */
  const words = await wordsOf(window)

  for (const [how, where] of MODES) {
    window.faults = { reads: { how } }
    await window.open(path, { isReady: false })
    found.push(...(await verdictOn(window, { rule: 'сбой', where, usual, words })))
    for (const [request, { length }] of Map.groupBy(window.asked, (one) => one)) {
      if (!request.startsWith('GET /api/') || length <= FEW_READS) continue
      found.push(ofRequest('сбой: долбит сервер', request, `${length} раз за минуту`))
    }
  }

  /* One request out of several failed: that is when pages most often stay silent. */
  for (const read of reads.length > 1 ? reads.slice(0, MAX_READS) : []) {
    window.faults = { reads: { how: 'refuse', path: read } }
    await window.open(path, { isReady: false })
    const verdict = await verdictOn(window, { rule: 'сбой одного запроса', where: read, usual, words })
    /* An unimportant counter in the header is silent on every page: the cause is the request. */
    found.push(...verdict.map((finding) => ({ ...finding, kind: steady(read), isShared: true })))
  }

  window.faults = { reads: { how: 'drop' } }
  await window.open(path, { isReady: false })
  await minute(window, usual)
  window.faults = {}
  await comeBack(window)
  const missing = lostOf(usual, await minute(window, usual))
  if (missing.length > usual.size * 0.3) {
    found.push(ofPage('связь вернулась, а страница нет', '', `нет строк: ${quoted(missing)}`))
  }

  /* There is data on screen, but rereading it failed: the person must be told that it is stale. */
  await window.open(path)
  await window.skip(61_000)
  await delay(300)
  const shown = new Set(await window.call('lines'))
  const asked = window.asked.length
  window.faults = { reads: { how: 'refuse' } }
  await comeBack(window)
  const { flashed } = await minute(window, shown)
  /* A read the project has marked as silent about its failure, such as a counter in the menu, is not expected to say anything. */
  const silent = await window.call('silentReads')
  const owed = readsOf({ asked: window.asked.slice(asked) }).filter((read) => !silent.includes(read))
  if (owed.length > 0 && !words.failure.test(flashed)) {
    found.push(ofRequest('обновление упало: молчит', owed.toSorted().join(', ')))
  }
  return found
}

/** The page sits idle and the server is silent: one URL is requested no more than four times a minute. */
export async function idle(window: InspectWindow): Promise<Finding[]> {
  const before = window.asked.length
  for (let tick = 0; tick < 12; tick += 1) {
    await window.skip(5_000)
    await delay(REACT_MS)
    await until(window.isQuiet, 1_000)
  }
  const reads = window.asked.slice(before).filter((request) => request.startsWith('GET '))
  return [...Map.groupBy(reads, (request) => request)]
    .filter(([, { length }]) => length > 4)
    .map(([request, { length }]) => ofRequest('перечитывает в простое', request, `${length} раз за минуту`))
}

const NEW_BUILD = 'ffffffff-0000-4000-8000-000000000000'

/** A new version is out: the notification does not cover buttons and fields, and the empty space around it does not catch clicks. */
export async function version(window: InspectWindow): Promise<Finding[] | undefined> {
  const { version: words } = await wordsOf(window)
  const usual = new Set(await window.call('lines'))
  const idOf = ({ rule, kind, where }: Finding): string => `${rule} | ${kind} | ${where}`
  const covered = new Set((await window.call('measure', 'layout')).map(idOf))
  const headers = { 'x-app-build-id': NEW_BUILD }
  await window.page.route('**/builds/latest.json*', (route) =>
    route.fulfill({ headers, json: { id: NEW_BUILD, timestamp: Date.now() } }),
  )
  /* Pods are queried with the page's own probes. */
  await window.page.route('**', (route) =>
    route.request().method() === 'HEAD' ? route.fulfill({ status: 200, headers }) : route.fallback(),
  )
  const isTold = async (): Promise<boolean> => {
    const fresh = (await window.call('lines')).filter((line) => !usual.has(line))
    return new RegExp(words, 'iu').test(fresh.join(' '))
  }
  for (let tick = 0; tick < 12 && !(await isTold()); tick += 1) {
    await window.skip(15_000)
    await delay(REACT_MS)
    await until(window.isQuiet, 1_000)
  }
  if (!(await isTold())) return undefined
  /* The notice steps aside for what the page has at its bottom. */
  await window.skip(1_000)
  await until(window.isQuiet, 1_000)
  await window.call('finishAnimations')
  const found = (await window.call('measure', 'layout'))
    .filter((finding) => ['накрыто', 'закреплённое закрыло'].includes(finding.rule) && !covered.has(idOf(finding)))
    .map((finding) => ({ ...finding, rule: 'уведомление закрыло кнопку' }))
  const band = await window.call('toastBand', words)
  return band === undefined ? found : [...found, band]
}
