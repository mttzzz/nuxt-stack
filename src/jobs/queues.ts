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
  /** Срок отметки «жив», от 10 с и меньше `expireInSeconds`; обновляет её сам воркер. Задачу умершего пода надзор снимает по
   *  нему, а не ждёт конца бюджета. Короче полутора минут снимет и живую, если сеть до базы умрёт молча: запрос шины ждёт ответа минуту.
   *  Обработчик, занявший цикл событий дольше срока, тоже сочтут умершим. */
  heartbeatSeconds?: number
  /** Интервал опроса, по умолчанию 5 с. LISTEN/NOTIFY нет: PgBouncer в режиме transaction его не держит. */
  pollingIntervalSeconds?: number
}

export type QueueRegistry = Readonly<Record<string, QueueSpec>>

/* Пока задача умершего пода числится в работе, `exclusive` отбрасывает каждый следующий тик: без отметки — до конца бюджета. Но ложная
   смерть хуже лишнего ожидания: рядом с живым тиком начался бы второй. Поэтому срок втрое больше срока запроса (`database.ts`), и обрыв
   сети до двух минут живой тик переживает. */
const HEARTBEAT_SECONDS = 180

/** Очередь тика расписания: не больше одного в очереди или в работе, даже при нескольких подах; без повторов — следующий
 *  придёт сам. Бюджет `expireInSeconds` добавляет очередь: он меньше интервала расписания и больше `heartbeatSeconds`. */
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
  heartbeatSeconds: HEARTBEAT_SECONDS,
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

/** Реестр очередей: ключи — имена. Кривое описание бросает при загрузке модуля, а не на старте первого пода, где pg-boss
 *  ответил бы невнятным assert или принял бы его не так, как задумано. */
export function defineQueues<const R extends QueueRegistry>(registry: R): { readonly [Name in keyof R]: QueueSpec } {
  const problems = Object.entries(registry).flatMap(([name, spec]) => specProblems(name, spec))
  if (problems.length > 0) throw new Error(`реестр очередей:\n${problems.join('\n')}`)
  return registry
}

/** Очереди реестра, которых в базе ещё нет. */
export async function missingQueues(boss: Pick<PgBoss, 'getQueues'>, queues: QueueRegistry): Promise<QueueRegistry> {
  const stored = new Set((await boss.getQueues(Object.keys(queues))).map(({ name }) => name))
  return Object.fromEntries(Object.entries(queues).filter(([name]) => !stored.has(name)))
}

/** Сводит очереди в базе к реестру. Идемпотентно и безопасно на нескольких подах разом. `deadLetter` — уже заведённая очередь, куда
 *  pg-boss кладёт копию каждой проваленной задачи. */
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
      /* Необязательное, убранное из реестра, сбрасывается явно: иначе оно осталось бы в базе навсегда. */
      const { retryDelayMax = null, heartbeatSeconds = null } = spec
      await boss.updateQueue(name, { ...options, retryDelayMax, heartbeatSeconds })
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
