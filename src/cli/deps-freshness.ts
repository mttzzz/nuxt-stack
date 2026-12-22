import { appendFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

import { loadPins, type Pin, type PinReading, readPin, type Sources } from './pins.ts'

/* СВЕЖЕСТЬ ПИНОВ. Ничего не правит: Bun — рантайм прода, шаблон — вся выкатка, такой бамп решает человек. Отставание — не отказ: код 0, о нём
   говорит текст issue. Код 1 — пин не прочитан или источник молчит: «сравнили, что смогли» закрыло бы issue при отставшем пине. */

const ATTEMPTS = 3

type Json = Record<string, unknown>

async function getJson(url: string): Promise<Json> {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'nuxt-stack-deps-freshness',
    /* Токен необязателен: он лишь поднимает лимит запросов. */
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }
  let failure = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    /* oxlint-disable no-await-in-loop -- попытки по очереди, с паузой */
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })
      if (response.ok) {
        const body: Json = await response.json()
        return body
      }
      failure = `HTTP ${response.status}`
      if (response.status < 500 && response.status !== 429) break
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (attempt < ATTEMPTS) await delay(attempt * 1_000)
    /* oxlint-enable no-await-in-loop */
  }
  throw new Error(`${url}: ${failure}`)
}

async function githubField(path: string, field: string): Promise<string> {
  const url = `https://api.github.com/repos/${path}`
  const value = (await getJson(url))[field]
  if (typeof value !== 'string' || value === '') throw new Error(`${url}: в ответе нет ${field}`)
  return value
}

const GITHUB: Sources = {
  githubRelease: (repo) => githubField(`${repo}/releases/latest`, 'tag_name'),
  githubHead: (repo, branch) => githubField(`${repo}/commits/${branch}`, 'sha'),
}

const numbersOf = (version: string): number[] => (version.match(/\d+/gu) ?? []).map(Number)

/** Больше нуля — `a` новее. По числам, а не строкой: `1.10.0` новее `1.9.0`. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [numbersOf(a), numbersOf(b)]
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

export interface PinState extends PinReading {
  pin: Pin
  latest: string
  behind: boolean
}

export interface Report {
  states: PinState[]
  problems: string[]
}

export async function checkPins(root: string, pins: readonly Pin[], sources: Sources): Promise<Report> {
  const problems: string[] = []
  const states = await Promise.all(
    pins.map(async (pin): Promise<PinState[]> => {
      try {
        const reading = readPin(root, pin)
        if (reading === undefined) return []
        const latest = await pin.latest(sources)
        const behind = pin.exact ? latest !== reading.version : compareVersions(latest, reading.version) > 0
        return [{ ...reading, pin, latest, behind }]
      } catch (error) {
        problems.push(`${pin.id}: ${error instanceof Error ? error.message : String(error)}`)
        return []
      }
    }),
  )
  return { states: states.flat(), problems: problems.toSorted() }
}

const short = (version: string): string => (/^[0-9a-f]{40}$/u.test(version) ? version.slice(0, 7) : version)

/** Тело issue: что отстало и как обновлять. Пусто — отставших нет. */
export function issueBody(report: Report): string {
  const behind = report.states.filter((state) => state.behind)
  if (behind.length === 0) return ''
  const list = behind.map(
    ({ pin, version, latest, where }) =>
      `- ${pin.title}: пин **${short(version)}**, вышла **${short(latest)}** (\`${where}\`)`,
  )
  const hints = behind.flatMap(({ pin }) => (pin.how === undefined ? [] : [`- ${pin.how}`]))
  return [...list, '', 'Каждый пункт — отдельный коммит. Порядок:', ...hints].join('\n')
}

export async function main(args: readonly string[]): Promise<void> {
  const [flag, output] = args
  if (flag !== undefined && (flag !== '--github-output' || !output)) {
    throw new Error(`непонятные аргументы: ${args.join(' ')}; допустимо --github-output <файл>`)
  }
  const root = process.cwd()
  const report = await checkPins(root, await loadPins(root), GITHUB)
  for (const { pin, version, latest, where, behind } of report.states) {
    console.log(`${behind ? 'ОТСТАЁТ ' : 'актуален'} ${pin.id}: ${short(version)} → ${short(latest)} (${where})`)
  }
  if (report.problems.length > 0) throw new Error(`не проверено:\n${report.problems.join('\n')}`)
  if (output) {
    const body = issueBody(report)
    const count = report.states.filter((state) => state.behind).length
    /* Случайный разделитель: текст из чужих релизов не подделает конец значения. */
    const end = `END_${crypto.randomUUID()}`
    appendFileSync(output, `count=${count}\nbody<<${end}\n${body}\n${end}\n`)
  }
}
