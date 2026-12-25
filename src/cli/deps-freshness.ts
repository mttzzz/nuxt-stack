import { appendFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

import { loadPins, type Pin, type PinReading, readPin, type Sources } from './pins.ts'

/* PIN FRESHNESS. Changes nothing: Bun is the production runtime, the template is the whole rollout,
   a human decides on such a bump. Lagging behind is not a failure: code 0, the issue text reports it.
   Code 1 means a pin was not read or a source is silent: "compared what we could" would close the issue
   while a pin lags behind. */

const ATTEMPTS = 3

type Json = Record<string, unknown>

async function getJson(url: string): Promise<Json> {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'nuxt-stack-deps-freshness',
    /* The token is optional: it only raises the request limit. */
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }
  let failure = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    /* oxlint-disable no-await-in-loop -- attempts go one by one, with a pause */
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

/** Greater than zero: `a` is newer. Compared as numbers, not as a string: `1.10.0` is newer than `1.9.0`. */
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

/** Issue body: what lags behind and how to update it. Empty: nothing lags behind. */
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
    /* Random delimiter: text from other projects' releases cannot forge the end of the value. */
    const end = `END_${crypto.randomUUID()}`
    appendFileSync(output, `count=${count}\nbody<<${end}\n${body}\n${end}\n`)
  }
}
