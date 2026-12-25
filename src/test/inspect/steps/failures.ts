/* СЕРВЕР ОТКАЗАЛ ИЛИ МОЛЧИТ, А СТРАНИЦА ОТКРЫТА: экран обязан сказать об этом словами. Минуты проматываются: часы страницы подставные. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding } from '../browser/api.ts'
import { steady } from '../keys.ts'
import { until } from '../wait.ts'
import type { Fault, InspectWindow } from '../window.ts'
import { ofPage, ofRequest, readsOf } from './finding.ts'

/** Слова о сбое. */
export const SAYS =
  /не удал|не обновля|не получ|ошибк|нет связи|нет сети|недоступ|не отвеча|повтор|попробуйте|обновите|сбой|не загруз|прервал|проверьте|что-то пошло|отказ|нельзя|некоррект|неверн/iu
/** Слова для разработчика. */
export const TECHNICAL =
  /\[(?:GET|POST|PUT|PATCH|DELETE)\]|Failed to fetch|\/api\/\S+|\bundefined\b|\[object |Internal Server Error|FetchError|Load failed/u
const EMPTY = /не найден[оыа]?|нет данных|пока нет|ничего нет|ничего не найдено|список пуст/iu

const MODES: readonly [how: Fault, name: string][] = [
  ['refuse', 'ответ 500'],
  ['drop', 'обрыв сети'],
  ['hang', 'сервер молчит'],
]
/** Столько запросов падает по одному: дальше у страницы всё то же. */
const MAX_READS = 8
const MINUTE = { ticks: 16, tickMs: 4_000 }
/** Клиент запросов пакета спрашивает десять раз: пять попыток, а через полминуты ещё пять. */
const FEW_READS = 12
/** За столько страница отвечает на ход часов: перерисовалась или отправила запрос. */
const REACT_MS = 40

interface Minute {
  /** Все новые слова, даже мелькнувшие. */
  flashed: string
  /** Новые слова, оставшиеся на экране. */
  now: string
  lines: string[]
}

/** Минута со страницей; `usual` — строки, которые на ней и так есть. */
async function minute(window: InspectWindow, usual: ReadonlySet<string>): Promise<Minute> {
  const said = new Set<string>()
  const read = async (): Promise<string[]> => {
    const lines = await window.call('lines')
    for (const line of lines) if (!usual.has(line)) said.add(line)
    return lines
  }
  /* Пока страница не спросила данных, сказать ей не о чем. */
  await until(() => readsOf(window).length > 0, 8_000)
  const isHanging = window.faults.reads?.how === 'hang'
  for (let tick = 0; tick < MINUTE.ticks; tick += 1) {
    await window.skip(MINUTE.tickMs)
    await delay(REACT_MS)
    /* Часы страницы подставные, а сеть настоящая: на занятой машине ответ идёт дольше. */
    if (!isHanging) await until(window.isQuiet, 1_000)
    await read()
  }
  const lines = await read()
  return { flashed: [...said].join(' '), now: lines.filter((line) => !usual.has(line)).join(' '), lines }
}

/* Сеть пропала и вернулась, и на вкладку вернулись. Возврату без пропажи клиенты запросов не верят, поэтому события — от самого браузера. */
async function comeBack(window: InspectWindow): Promise<void> {
  const context = window.page.context()
  await context.setOffline(true)
  await context.setOffline(false)
  await window.call('comeBack')
}

const lostOf = (usual: ReadonlySet<string>, { lines }: Minute): string[] =>
  [...usual].filter((line) => !lines.includes(line))
const quoted = (lines: readonly string[]): string => lines.slice(0, 3).join(' / ').slice(0, 80)

/** Что не так с экраном через минуту после сбоя. */
async function verdictOn(
  window: InspectWindow,
  { rule, where, usual }: { rule: string; where: string; usual: ReadonlySet<string> },
): Promise<Finding[]> {
  const seen = await minute(window, usual)
  const technical = TECHNICAL.exec(`${seen.flashed} ${seen.now}`)?.[0]
  if (technical !== undefined) return [ofPage(`${rule}: технический текст`, where, technical.slice(0, 60))]
  const screen = seen.lines.join(' ')
  if (screen.length < 30 && !seen.lines.some((line) => usual.has(line))) {
    return [ofPage(`${rule}: пустой экран`, where, screen)]
  }
  /* Words about the failure next to «nothing found» do not take it back. */
  const lie = EMPTY.exec(seen.now)?.[0]
  if (lie !== undefined) {
    let beside = SAYS.test(seen.flashed) ? ', а слова о сбое мелькнули и ушли' : ''
    if (SAYS.test(seen.now)) beside = ', и рядом слова о сбое'
    return [ofPage(`${rule}: выдан за пустоту`, where, `«${lie}»${beside}`)]
  }
  if (SAYS.test(seen.now)) return []
  const lost = lostOf(usual, seen)
  /* Пропадать нечему — и говорить не о чем: форма создания без справочника цела. */
  if (lost.length === 0 || SAYS.test(seen.flashed)) return []
  const state = (await window.call('isLoading')) ? 'через минуту всё ещё грузится' : 'нового на экране ничего'
  return [ofPage(`${rule}: молчит`, where, `${state}; пропало: ${quoted(lost)}`)]
}

/** Все чтения страницы падают тремя способами, потом по одному; потом связь возвращается, а потом падает обновление. */
export async function failures(window: InspectWindow, path: string): Promise<Finding[] | undefined> {
  const reads = readsOf(window)
  if (reads.length === 0) return undefined
  const found: Finding[] = []
  const usual = new Set(await window.call('lines'))

  for (const [how, where] of MODES) {
    window.faults = { reads: { how } }
    await window.open(path, { isReady: false })
    found.push(...(await verdictOn(window, { rule: 'сбой', where, usual })))
    for (const [request, { length }] of Map.groupBy(window.asked, (one) => one)) {
      if (!request.startsWith('GET /api/') || length <= FEW_READS) continue
      found.push(ofRequest('сбой: долбит сервер', request, `${length} раз за минуту`))
    }
  }

  /* Упал один запрос из нескольких: чаще всего молчат именно тогда. */
  for (const read of reads.length > 1 ? reads.slice(0, MAX_READS) : []) {
    window.faults = { reads: { how: 'refuse', path: read } }
    await window.open(path, { isReady: false })
    const verdict = await verdictOn(window, { rule: 'сбой одного запроса', where: read, usual })
    /* Неважный счётчик в шапке молчит на каждой странице: причина — запрос. */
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

  /* Данные на экране есть, а перечитать их не вышло: человек обязан узнать, что они старые. */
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
  if (owed.length > 0 && !SAYS.test(flashed)) {
    found.push(ofRequest('обновление упало: молчит', owed.toSorted().join(', ')))
  }
  return found
}

/** Страница стоит — сервер молчит: за минуту один адрес спрашивают не больше четырёх раз. */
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
const VERSION_WORDS = 'верси|обнов'

/** Вышла новая версия: уведомление не закрывает кнопки и поля, а пустота вокруг него не ловит нажатий. */
export async function version(window: InspectWindow): Promise<Finding[] | undefined> {
  const usual = new Set(await window.call('lines'))
  const idOf = ({ rule, kind, where }: Finding): string => `${rule} | ${kind} | ${where}`
  const covered = new Set((await window.call('measure', 'layout')).map(idOf))
  const headers = { 'x-app-build-id': NEW_BUILD }
  await window.page.route('**/builds/latest.json*', (route) =>
    route.fulfill({ headers, json: { id: NEW_BUILD, timestamp: Date.now() } }),
  )
  /* Поды спрашивают пробами самой страницы. */
  await window.page.route('**', (route) =>
    route.request().method() === 'HEAD' ? route.fulfill({ status: 200, headers }) : route.fallback(),
  )
  const isTold = async (): Promise<boolean> => {
    const fresh = (await window.call('lines')).filter((line) => !usual.has(line))
    return new RegExp(VERSION_WORDS, 'iu').test(fresh.join(' '))
  }
  for (let tick = 0; tick < 12 && !(await isTold()); tick += 1) {
    await window.skip(15_000)
    await delay(REACT_MS)
    await until(window.isQuiet, 1_000)
  }
  if (!(await isTold())) return undefined
  await window.call('finishAnimations')
  const found = (await window.call('measure', 'layout'))
    .filter((finding) => ['накрыто', 'закреплённое закрыло'].includes(finding.rule) && !covered.has(idOf(finding)))
    .map((finding) => ({ ...finding, rule: 'уведомление закрыло кнопку' }))
  const band = await window.call('toastBand', VERSION_WORDS)
  return band === undefined ? found : [...found, band]
}
