/* THE POD'S SUMS, its own and those of its tabs, handed to the gate every 15 s. No request waits for it, and what is lost is lost. How to add
   a counter: `./metrics.ts`. */

import { callGate, type Gate, isBarred } from './gate-client.ts'
import { isTime, readReport } from './metrics.ts'
import { createSums, sumsOf } from './sums.ts'

const EVERY_MS = 15_000
/* A gate of a former version does not know the call. During its rollout one of the two may be new already. */
const QUIET_MS = 10 * 60_000
/* A tab reports with each pass, once in nine minutes; one session has a few dozens of tabs at most. */
const REPORTS_MAX = 60
const REPORTS_MS = 10 * 60_000
const REPORT_LENGTH = 4000

let isOn = false
const sums = createSums(isTime, () => isOn)

/** Anywhere on the server. Without a gate they do nothing. */
export const { count, observe } = sums

type Look = (seconds: number) => unknown
const looks = new Set<Look>()
/** Runs before each delivery, `seconds` after the former one: for what does not happen but is, the size of a table. */
export function everyDelivery(look: Look): () => void {
  looks.add(look)
  return () => looks.delete(look)
}

const reports = new Map<string, number>()
let reportsFrom = 0

/** What a tab has said beside its question. `session`: whose, to hold back one that asks without an end. */
export function takeReport(text: string | null, session: string): void {
  if (!isOn || text === null) return
  const now = performance.now()
  if (now - reportsFrom > REPORTS_MS) {
    reports.clear()
    reportsFrom = now
  }
  const before = reports.get(session) ?? 0
  reports.set(session, before + 1)
  if (before >= REPORTS_MAX || text.length > REPORT_LENGTH) {
    count('tab_reports', 1, 'refused')
    return
  }
  const report = readReport(sumsOf(text))
  for (const sum of report.sums) sums.add(sum)
  count('tab_reports', 1, report.isCut ? 'cut' : 'taken')
}

/** Returns the end: the last sums are handed over. */
export function startStats(gate: Gate, everyMs = EVERY_MS): () => Promise<void> {
  let last = performance.now()
  let quietUntil = 0
  isOn = true

  async function deliver(): Promise<void> {
    const now = performance.now()
    if (now < quietUntil) return
    isOn = true
    const seconds = (now - last) / 1000
    last = now
    /* What a look could not learn is not told, the rest is. */
    await Promise.allSettled(Array.from(looks, async (look) => look(seconds)))
    const taken = sums.take()
    if (taken.length === 0) return
    const reply = await callGate(gate, 'stats', { sums: taken })
    if (reply.is === 'done') return
    if (reply.is === 'lost' && !isBarred(reply.status)) for (const sum of taken) sums.add(sum)
    else {
      isOn = false
      sums.take()
      quietUntil = performance.now() + QUIET_MS
    }
  }

  let running: Promise<void> | undefined
  const run = (): Promise<void> =>
    (running ??= deliver().finally(() => {
      running = undefined
    }))
  const timer = setInterval(() => void run(), everyMs)
  timer.unref()
  return async () => {
    clearInterval(timer)
    await running
    await run()
    isOn = false
  }
}
