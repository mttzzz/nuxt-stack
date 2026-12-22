import { isDeepStrictEqual } from 'node:util'

import type { PgBoss, Schedule, ScheduleOptions } from 'pg-boss'
import { z } from 'zod'

import type { QueueRegistry, QueueSpec } from './queues.ts'

/* Расписание pg-boss — строка `pgboss.schedule` с ключом (имя, ключ владельца): тик кладёт задачу в очередь с тем же именем,
   поэтому имя расписания равно имени очереди. Тики порождает только экземпляр с `schedule: true`, время cron — UTC. */

export interface ScheduleSpec {
  /** Пять числовых полей, время UTC: минута, час, день месяца, месяц, день недели. */
  cron: string
  /** Тик, наступивший без единого ведущего расписания пода (выкатка, простой): `once` — одна задача за последний пропущенный,
   *  `skip` — ничего. */
  missed: 'once' | 'skip'
}

export type ScheduleRegistry = Readonly<Record<string, ScheduleSpec>>

/** Тело задачи-тика: версия формата, как у любого тела очереди. Периода в нём нет — обработчик берёт его из своих данных. */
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

/* `*`, число или диапазон, с необязательным шагом. Имена дней и расширения (L, W, #) не нужны ни одному реестру. */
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
  /* pg-boss принял бы и четыре поля, и шесть, а четыре прочёл бы как совсем другое расписание. */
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
  /* Рестарт пода в минуту запуска не должен съедать сутки, а частому расписанию после простоя нужен следующий тик, а не
     нагоняющая задача. Минута и час одним числом — срабатывает не чаще раза в сутки. */
  const missed = /^\s*\d+\s+\d+\s/u.test(spec.cron) ? 'once' : 'skip'
  if (spec.missed !== missed) problems.push(`missed «${spec.missed}» при cron «${spec.cron}»: нужен ${missed}`)
  return problems.map((problem) => `${name}: ${problem}`)
}

/** Реестр расписаний: ключи — имена очередей. Кривое описание бросает при загрузке модуля, а не на старте первого пода. */
export function defineSchedules<const R extends ScheduleRegistry>(
  registry: R,
  queues: Readonly<Record<keyof R & string, QueueSpec>>,
): { readonly [Name in keyof R]: ScheduleSpec } {
  const problems = Object.entries(registry).flatMap(([name, spec]) => specProblems(name, spec, queues))
  if (problems.length > 0) throw new Error(`реестр расписаний:\n${problems.join('\n')}`)
  return registry
}

/* pg-boss отдаёт список страницей. Заполненная страница могла оборваться, и «лишнее» по ней не посчитать. */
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

/** Сводит `pgboss.schedule` к реестру и отдаёт имена записанных и снятых. Идемпотентно: совпавшая строка не пишется. Очереди
 *  расписаний уже должны существовать.
 *
 *  Чужое не трогается: строки владельца отличает ключ `owner`, а расписание, заведённое руками, живёт с пустым ключом. Но имя,
 *  занятое и под другим ключом, — почти всегда след прежнего имени шины: такие тики пойдут вдобавок к нашим, и их имена отдаёт
 *  `doubled`. Снятое из реестра расписание снимается и тогда, когда его очереди в реестре уже нет: иначе тики копились бы без
 *  потребителя. */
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
