import type { PgBoss, QueuePolicy } from 'pg-boss'

/* Реестр — единственный источник опций очередей. `createQueue` существующую очередь не обновляет, поэтому старт шины сводит
   очереди в базе к реестру, и правка опции доезжает с выкаткой. */

const DAY_SECONDS = 86_400

/** Правило pg-boss для имён очередей и расписаний и для ключей расписаний. */
export const OBJECT_NAME = /^[\w.\-/]+$/u

export interface QueueSpec {
  /** `standard` по умолчанию. Созданной очереди её не сменить: новая политика — новая очередь (`<имя>.v2`). */
  policy?: QueuePolicy
  /** Бюджет обработчика, не больше суток: дальше повтор или провал. */
  expireInSeconds: number
  /** Сколько неисполненная задача живёт до удаления. */
  retentionSeconds: number
  /** Сколько запись хранится после завершения; 0 — не удаляется никогда. */
  deleteAfterSeconds: number
  retryLimit: number
  retryDelay: number
  retryBackoff: boolean
  /** Потолок паузы между повторами; только с `retryBackoff`. */
  retryDelayMax?: number
  /** Интервал опроса, по умолчанию 5 с. LISTEN/NOTIFY нет: PgBouncer в режиме transaction его не держит. */
  pollingIntervalSeconds?: number
}

export type QueueRegistry = Readonly<Record<string, QueueSpec>>

/** Очередь тика расписания: не больше одного в очереди или в работе, даже при нескольких подах; без повторов — следующий
 *  придёт сам. Бюджет `expireInSeconds` добавляет очередь, и он меньше интервала расписания. */
export const SCHEDULE_TICK = {
  policy: 'exclusive',
  retentionSeconds: DAY_SECONDS,
  deleteAfterSeconds: 7 * DAY_SECONDS,
  retryLimit: 0,
  retryDelay: 0,
  retryBackoff: false,
  pollingIntervalSeconds: 15,
} as const satisfies Omit<QueueSpec, 'expireInSeconds'>

/** Очередь ротации ассетов: проход идёт раз в сутки или неделю, и пропущенный ждал бы следующих, поэтому он повторяется. */
export const ASSETS_ROTATION = {
  policy: 'exclusive',
  expireInSeconds: 900,
  retentionSeconds: 7 * DAY_SECONDS,
  deleteAfterSeconds: 7 * DAY_SECONDS,
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
  retryDelayMax: 600,
  pollingIntervalSeconds: 30,
} as const satisfies QueueSpec

/* Описания приходят в реестр объектами без типа, лишнее свойство TS в них не ловит: опечатка в необязательной опции молча
   терялась бы. `satisfies` держит список равным типу. */
const SPEC_KEYS: ReadonlySet<string> = new Set(
  Object.keys({
    policy: true,
    expireInSeconds: true,
    retentionSeconds: true,
    deleteAfterSeconds: true,
    retryLimit: true,
    retryDelay: true,
    retryBackoff: true,
    retryDelayMax: true,
    pollingIntervalSeconds: true,
  } satisfies Record<keyof QueueSpec, true>),
)

function specProblems(name: string, spec: QueueSpec): string[] {
  const { expireInSeconds, retryBackoff, retryDelay, retryDelayMax, pollingIntervalSeconds } = spec
  const problems: string[] = []
  if (!OBJECT_NAME.test(name)) problems.push('в имени допустимы латинские буквы, цифры и _ - . /')
  for (const key of Object.keys(spec)) if (!SPEC_KEYS.has(key)) problems.push(`неизвестная опция ${key}`)
  if (!Number.isInteger(expireInSeconds) || expireInSeconds < 1 || expireInSeconds > DAY_SECONDS) {
    problems.push(`expireInSeconds ${String(expireInSeconds)} вне 1…${String(DAY_SECONDS)}`)
  }
  for (const key of ['retryLimit', 'retryDelay', 'retryDelayMax'] as const) {
    const value = spec[key]
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      problems.push(`${key} ${String(value)}: нужно целое число не меньше нуля`)
    }
  }
  if (retryDelayMax !== undefined && !retryBackoff) problems.push('retryDelayMax задан без retryBackoff')
  if (retryDelayMax !== undefined && retryDelayMax < retryDelay) problems.push('retryDelayMax меньше retryDelay')
  if (spec.retentionSeconds < 1) problems.push('retentionSeconds меньше секунды')
  if (spec.deleteAfterSeconds < 0) problems.push('deleteAfterSeconds отрицателен')
  if (pollingIntervalSeconds !== undefined && pollingIntervalSeconds < 0.5) {
    problems.push('pollingIntervalSeconds меньше 0.5')
  }
  return problems.map((problem) => `${name}: ${problem}`)
}

/** Реестр очередей: ключи — имена. Кривое описание бросает при загрузке модуля, а не на старте первого пода, где pg-boss
 *  ответил бы невнятным assert или принял бы его не так, как задумано. */
export function defineQueues<const R extends QueueRegistry>(registry: R): { readonly [Name in keyof R]: QueueSpec } {
  const problems = Object.entries(registry).flatMap(([name, spec]) => specProblems(name, spec))
  if (problems.length > 0) throw new Error(`реестр очередей:\n${problems.join('\n')}`)
  return registry
}

/** Сводит очереди в базе к реестру. Идемпотентно и безопасно на нескольких подах разом. */
export async function ensureQueues(
  boss: Pick<PgBoss, 'createQueue' | 'getQueues' | 'updateQueue'>,
  queues: QueueRegistry,
): Promise<void> {
  const entries = Object.entries(queues)
  await Promise.all(
    entries.map(async ([name, { policy = 'standard', pollingIntervalSeconds: _, retryDelayMax, ...options }]) => {
      /* Ключ со значением undefined pg-boss отвергает, поэтому необязательный — условным spread. */
      await boss.createQueue(name, { policy, ...options, ...(retryDelayMax === undefined ? {} : { retryDelayMax }) })
      /* Потолок, убранный из реестра, сбрасывается явно: иначе он остался бы в базе навсегда. */
      await boss.updateQueue(name, { ...options, retryDelayMax: retryDelayMax ?? null })
    }),
  )

  /* Чужую политику `updateQueue` не лечит, а работать на ней нельзя: standard вместо exclusive исполнит тик дважды. */
  const stored = await boss.getQueues(entries.map(([name]) => name))
  for (const [name, { policy = 'standard' }] of entries) {
    const actual = stored.find((queue) => queue.name === name)?.policy
    if (actual !== policy) {
      throw new Error(
        `очередь ${name}: политика в базе «${String(actual)}», в реестре «${policy}». Сменить её нельзя — заведите очередь ` +
          'с новым именем (<имя>.v2)',
      )
    }
  }
}
