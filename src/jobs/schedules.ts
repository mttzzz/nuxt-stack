import { isDeepStrictEqual } from 'node:util'

import type { PgBoss, Schedule, ScheduleOptions } from 'pg-boss'
import { z } from 'zod'

import type { QueueRegistry, QueueSpec } from './queues.ts'

/* A pg-boss schedule is a `pgboss.schedule` row keyed by (name, owner key): a tick puts a job into the queue of the same name,
   so the schedule name equals the queue name. Only an instance with `schedule: true` produces ticks; cron time is UTC. */

export interface ScheduleSpec {
  /** Five numeric fields, time in UTC: minute, hour, day of month, month, day of week. */
  cron: string
  /** A tick that came due while no pod was running the schedules (rollout, downtime): `once` — one job for the
   *  last missed one, `skip` — nothing. */
  missed: 'once' | 'skip'
}

export type ScheduleRegistry = Readonly<Record<string, ScheduleSpec>>

/** Body of a tick job: the format version, as in any queue body. It has no period — the handler takes it from its own data. */
export const SCHEDULE_TICK_DATA = { v: 1 } as const

export const scheduleTickSchema = z.object({ v: z.literal(SCHEDULE_TICK_DATA.v) })

export type ScheduleTick = z.infer<typeof scheduleTickSchema>

const CRON_FIELDS = [
  { label: 'минута', min: 0, max: 59 },
  { label: 'час', min: 0, max: 23 },
  { label: 'день месяца', min: 1, max: 31 },
  { label: 'месяц', min: 1, max: 12 },
  { label: 'день недели', min: 0, max: 7 },
] as const

/* `*`, a number or a range, with an optional step. No registry needs day names or extensions (L, W, #). */
const CRON_ITEM = /^(?:\*|(?<from>\d+)(?:-(?<to>\d+))?)(?:\/(?<step>\d+))?$/u

function itemProblem(item: string, min: number, max: number): string | undefined {
  const match = CRON_ITEM.exec(item)
  if (match === null) return 'допустимы *, число, диапазон a-b и шаг /n'
  const { from, to, step } = match.groups ?? {}
  if (step !== undefined && Number(step) < 1) return 'шаг меньше единицы'
  if ([from, to].some((bound) => bound !== undefined && (Number(bound) < min || Number(bound) > max))) {
    return `вне ${String(min)}…${String(max)}`
  }
  return to !== undefined && Number(from) > Number(to) ? 'диапазон задан наоборот' : undefined
}

function cronProblems(cron: string): string[] {
  const fields = cron.trim().split(/\s+/u)
  /* pg-boss would accept both four fields and six, and would read four as a completely different schedule. */
  if (fields.length !== CRON_FIELDS.length)
    return [`cron «${cron}»: нужно пять полей, получено ${String(fields.length)}`]
  return CRON_FIELDS.flatMap(({ label, min, max }, index) =>
    (fields[index] ?? '').split(',').flatMap((item) => {
      const problem = itemProblem(item, min, max)
      return problem === undefined ? [] : [`cron «${cron}», ${label} «${item}»: ${problem}`]
    }),
  )
}

function specProblems(name: string, spec: ScheduleSpec, queues: QueueRegistry): string[] {
  const problems = cronProblems(spec.cron)
  if (queues[name] === undefined) problems.push('нет одноимённой очереди в реестре очередей')
  for (const key of Object.keys(spec)) if (key !== 'cron' && key !== 'missed') problems.push(`неизвестная опция ${key}`)
  /* A pod restart at the launch minute must not eat a whole day, while a frequent schedule needs the next tick
     after downtime, not a catch-up job. Minute and hour each a single number — fires at most once a day. */
  const missed = /^\s*\d+\s+\d+\s/u.test(spec.cron) ? 'once' : 'skip'
  if (spec.missed !== missed) problems.push(`missed «${spec.missed}» при cron «${spec.cron}»: нужен ${missed}`)
  return problems.map((problem) => `${name}: ${problem}`)
}

/** Schedule registry: keys are queue names. A malformed definition throws on module load, not when the first pod starts. */
export function defineSchedules<const R extends ScheduleRegistry>(
  registry: R,
  queues: Readonly<Record<keyof R & string, QueueSpec>>,
): { readonly [Name in keyof R]: ScheduleSpec } {
  const problems = Object.entries(registry).flatMap(([name, spec]) => specProblems(name, spec, queues))
  if (problems.length > 0) throw new Error(`реестр расписаний:\n${problems.join('\n')}`)
  return registry
}

/* pg-boss returns the list as a page. A full page may have been cut off, and the "extra" rows cannot be worked out from it. */
const LIST_LIMIT = 1_000

function inSync(row: Schedule, cron: string, options: ScheduleOptions): boolean {
  return (
    row.kind === 'cron' &&
    row.cron === cron &&
    row.timezone === options.tz &&
    isDeepStrictEqual(row.data, SCHEDULE_TICK_DATA) &&
    isDeepStrictEqual(row.options, options)
  )
}

/** Brings `pgboss.schedule` in line with the registry and returns the names written and removed. Idempotent: a matching
 *  row is not written. The schedule queues must already exist.
 *
 *  Rows that are not ours are left alone: the `owner` key marks the owner's rows, and a schedule created by hand has
 *  an empty key. But a name that is also taken under another key is almost always a leftover of the bus's former name:
 *  such ticks will fire in addition to ours, and `doubled` returns their names. A schedule dropped from the registry
 *  is removed even when its queue is no longer in the registry: otherwise ticks would pile up without a consumer. */
export async function ensureSchedules(
  boss: Pick<PgBoss, 'getSchedules' | 'schedule' | 'unschedule'>,
  schedules: ScheduleRegistry,
  owner: string,
): Promise<{ written: string[]; removed: string[]; doubled: string[] }> {
  const rows = await boss.getSchedules(undefined, undefined, { limit: LIST_LIMIT })
  if (rows.length >= LIST_LIMIT)
    throw new Error(`в pgboss.schedule не меньше ${String(LIST_LIMIT)} строк: сверка невозможна`)
  const own = new Map(rows.filter((row) => row.key === owner).map((row) => [row.name, row]))

  const written: string[] = []
  const writes: Promise<void>[] = []
  for (const [name, { cron, missed }] of Object.entries(schedules)) {
    const options: ScheduleOptions = { tz: 'UTC', key: owner, missed }
    const row = own.get(name)
    if (row === undefined || !inSync(row, cron, options)) {
      written.push(name)
      writes.push(boss.schedule(name, cron, SCHEDULE_TICK_DATA, options))
    }
  }
  const removed = [...own.keys()].filter((name) => schedules[name] === undefined)
  writes.push(...removed.map((name) => boss.unschedule(name, owner)))
  await Promise.all(writes)
  const doubled = rows.filter((row) => row.key !== owner && schedules[row.name] !== undefined)
  return { written, removed, doubled: doubled.map((row) => `${row.name} (ключ «${row.key}»)`) }
}

/** Deletes the ticks that wait in these queues, and nothing else: a job with any other body is somebody's work. Returns how many. */
export async function dropTicks(
  boss: Pick<PgBoss, 'findJobs' | 'deleteJob'>,
  queues: readonly string[],
): Promise<number> {
  const counts = await Promise.all(
    queues.map(async (queue) => {
      /* pg-boss looks for bodies that contain this one. */
      const found = await boss.findJobs(queue, { data: SCHEDULE_TICK_DATA, queued: true })
      const ticks = found.filter(({ data }) => isDeepStrictEqual(data, SCHEDULE_TICK_DATA)).map(({ id }) => id)
      if (ticks.length > 0) await boss.deleteJob(queue, ticks)
      return ticks.length
    }),
  )
  return counts.reduce((sum, count) => sum + count, 0)
}
