import type { PgBoss, QueuePolicy } from 'pg-boss'

/* The registry is the only source of queue options. `createQueue` does not update an existing queue, so bus
   startup brings the queues in the database in line with the registry, and an option change arrives with the
   rollout. */

const DAY_SECONDS = 86_400

/** pg-boss rule for queue and schedule names and for schedule keys. */
export const OBJECT_NAME = /^[\w.\-/]+$/u

export interface QueueSpec {
  /** `standard` by default. A created queue cannot change it: a new policy means a new queue (`<name>.v2`). */
  policy?: QueuePolicy
  /** Handler time budget, at most 24 hours: after that, a retry or a failure. */
  expireInSeconds: number
  /** How long an unexecuted job lives before it is deleted. */
  retentionSeconds: number
  /** How long the record is kept after completion; 0 means it is never deleted. */
  deleteAfterSeconds: number
  retryLimit: number
  retryDelay: number
  retryBackoff: boolean
  /** Ceiling of the delay between retries; only with `retryBackoff`. */
  retryDelayMax?: number
  /** Lifetime of the "alive" mark (heartbeat), from 10 s and less than `expireInSeconds`; the worker updates it itself.
   *  Supervision uses it to take the job away from a dead pod instead of waiting for the budget to end. If shorter than a minute
   *  and a half, it will also take away a live one when the network to the database dies silently: a bus query waits a minute for a reply.
   *  A handler that occupies the event loop longer than this lifetime will also be considered dead. */
  heartbeatSeconds?: number
  /** Polling interval, 5 s by default. No LISTEN/NOTIFY: PgBouncer in transaction mode does not support it. A `send` of the same process wakes
   *  the consumer without it, so a shorter one is worth its queries only for jobs of other pods, those sent in a transaction or for later, and repeats. */
  pollingIntervalSeconds?: number
}

export type QueueRegistry = Readonly<Record<string, QueueSpec>>

/* While a dead pod's job is still listed as active, `exclusive` discards every subsequent tick: without the mark, until the budget ends.
   But a false death is worse than extra waiting: a second tick would start alongside the live one. So the lifetime is three times
   the query timeout (`database.ts`), and a live tick survives a network outage of up to two minutes. */
const HEARTBEAT_SECONDS = 180

/** Queue of a schedule tick: at most one queued or active, even with several pods; no retries, the next one
 *  comes on its own. The queue adds the `expireInSeconds` budget: less than the schedule interval and greater than `heartbeatSeconds`. */
export const SCHEDULE_TICK = {
  policy: 'exclusive',
  retentionSeconds: DAY_SECONDS,
  deleteAfterSeconds: 7 * DAY_SECONDS,
  retryLimit: 0,
  retryDelay: 0,
  retryBackoff: false,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  pollingIntervalSeconds: 15,
} as const satisfies Omit<QueueSpec, 'expireInSeconds'>

/** Asset rotation queue: the pass runs once a day or a week, and a missed one would wait for the next, so it is retried. */
export const ASSETS_ROTATION = {
  policy: 'exclusive',
  expireInSeconds: 900,
  retentionSeconds: 7 * DAY_SECONDS,
  deleteAfterSeconds: 7 * DAY_SECONDS,
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
  retryDelayMax: 600,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  pollingIntervalSeconds: 30,
} as const satisfies QueueSpec

/* Specs reach the registry as untyped objects, and TS does not catch an excess property in them: a typo in an optional option would be
   silently lost. `satisfies` keeps the list equal to the type. */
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
    heartbeatSeconds: true,
    pollingIntervalSeconds: true,
  } satisfies Record<keyof QueueSpec, true>),
)

function specProblems(name: string, spec: QueueSpec): string[] {
  const { expireInSeconds, retryBackoff, retryDelay, retryDelayMax, heartbeatSeconds, pollingIntervalSeconds } = spec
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
  if (heartbeatSeconds !== undefined) {
    if (!Number.isInteger(heartbeatSeconds) || heartbeatSeconds < 10) {
      problems.push(`heartbeatSeconds ${String(heartbeatSeconds)}: нужно целое число не меньше 10`)
    }
    if (heartbeatSeconds >= expireInSeconds) {
      problems.push(
        `heartbeatSeconds ${String(heartbeatSeconds)} не меньше expireInSeconds ${String(expireInSeconds)}: ` +
          'напишите очереди heartbeatSeconds: undefined, задачу умершего пода снимет и сам бюджет',
      )
    }
  }
  if (pollingIntervalSeconds !== undefined && pollingIntervalSeconds < 0.5) {
    problems.push('pollingIntervalSeconds меньше 0.5')
  }
  return problems.map((problem) => `${name}: ${problem}`)
}

/** Queue registry: the keys are names. A malformed spec throws when the module loads, not at the first pod's startup, where pg-boss
 *  would answer with an unintelligible assert or accept it differently from what was intended. */
export function defineQueues<const R extends QueueRegistry>(registry: R): { readonly [Name in keyof R]: QueueSpec } {
  const problems = Object.entries(registry).flatMap(([name, spec]) => specProblems(name, spec))
  if (problems.length > 0) throw new Error(`реестр очередей:\n${problems.join('\n')}`)
  return registry
}

/** Registry queues that are not in the database yet. */
export async function missingQueues(boss: Pick<PgBoss, 'getQueues'>, queues: QueueRegistry): Promise<QueueRegistry> {
  const stored = new Set((await boss.getQueues(Object.keys(queues))).map(({ name }) => name))
  return Object.fromEntries(Object.entries(queues).filter(([name]) => !stored.has(name)))
}

/** Brings the queues in the database in line with the registry. Idempotent and safe on several pods in parallel. `deadLetter` is an already
 *  created queue where pg-boss puts a copy of every failed job. */
export async function ensureQueues(
  boss: Pick<PgBoss, 'createQueue' | 'getQueues' | 'updateQueue'>,
  queues: QueueRegistry,
  deadLetter?: string,
): Promise<void> {
  const entries = Object.entries(queues)
  await Promise.all(
    entries.map(async ([name, { policy = 'standard', pollingIntervalSeconds: _, ...spec }]) => {
      const options = { ...spec, deadLetter }
      await boss.createQueue(name, { policy, ...options })
      /* An optional setting removed from the registry is reset explicitly: otherwise it would stay in the database forever. */
      const { retryDelayMax = null, heartbeatSeconds = null } = spec
      await boss.updateQueue(name, { ...options, retryDelayMax, heartbeatSeconds })
    }),
  )

  /* `updateQueue` does not fix a mismatched policy, and running on it is wrong: standard, not exclusive, runs a tick twice. */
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
