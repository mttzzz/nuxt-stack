import type { SQL } from 'bun'
import type { NitroAppPlugin } from 'nitro/types'
import type { PgBoss, SendOptions } from 'pg-boss'
import type { output, ZodType } from 'zod'

import { assertBunVersion, createBus, createBusHandle, startUntilReady } from './bus.ts'
import { openBusPool } from './connection.ts'
import { createStartFailureReporter, logger } from './logging.ts'
import { shouldRegisterWorker, shouldRunSchedules } from './modes.ts'
import { ensureQueues, OBJECT_NAME, type QueueRegistry } from './queues.ts'
import { ensureSchedules, type ScheduleRegistry, type ScheduleTick, scheduleTickSchema } from './schedules.ts'
import { type JobHandler, registerWorker, type WorkOptions } from './worker.ts'

export interface JobsOptions<Q extends QueueRegistry, S extends ScheduleRegistry> {
  /** Имя приложения: `application_name` соединений шины и ключ его строк в `pgboss.schedule`. Со сменой имени прежние строки
   *  останутся в базе рядом с новыми, и каждый тик пойдёт дважды. */
  name: string
  queues: Q
  schedules?: S
  /** Адрес базы, по умолчанию `POSTGRES_URL`. Читается при первом обращении к шине. */
  url?: () => string
}

export interface Jobs<QueueName extends string, ScheduleName extends string> {
  /** Запущенная шина. Без потребителей (dev, сервер тестов) поднимается лениво, на первой отправке. */
  get: () => Promise<PgBoss>
  /** Кладёт задачу в очередь. `null` — вторую такую не пускает политика очереди или `singletonKey`. */
  send: (queue: QueueName, body: object, options?: SendOptions) => Promise<string | null>
  /** Ставит потребителя, повторяя, пока не выйдет; `false` — процесс начал выключаться раньше. */
  work: <S extends ZodType>(
    queue: QueueName,
    schema: S,
    handler: JobHandler<output<S>>,
    options?: WorkOptions,
  ) => Promise<boolean>
  /** Ставит потребителей тиков. Обработчик обязателен каждому расписанию: тики без него некому забрать. */
  workSchedules: (handlers: Readonly<Record<ScheduleName, JobHandler<ScheduleTick>>>) => Promise<boolean>
  /** Плагин Nitro: там, где процесс берёт задачи, поднимает шину в фоне и зовёт `register` — в нём ставят потребителей. */
  plugin: (register: () => void) => NitroAppPlugin
  /** Останавливает шину, затем закрывает её пул. Звать раньше закрытия пула приложения: активные задачи ещё ходят в базу.
   *  Остановка одна на процесс, повторный вызов получает её же. */
  stop: (timeoutMs: number) => Promise<void>
  /** Барьер готовности: поднялась ли шина хотя бы раз. `off` — где она ленивая, и в dev, где её схемы может не быть. */
  startupBarrier: () => boolean | 'off'
}

function defaultUrl(): string {
  const url = process.env.POSTGRES_URL
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  return url
}

/** Шина задач приложения: один экземпляр pg-boss и один его пул на процесс. Режим задаёт окружение (`modes.ts`). */
export function createJobs<const Q extends QueueRegistry, const S extends ScheduleRegistry>(
  options: JobsOptions<Q, S>,
): Jobs<keyof Q & string, keyof S & string> {
  const { name, queues, url = defaultUrl } = options
  const schedules: ScheduleRegistry = options.schedules ?? {}
  if (!OBJECT_NAME.test(name)) throw new Error(`имя шины «${name}»: допустимы латинские буквы, цифры и _ - . /`)

  /* Каждая попытка старта — новый экземпляр pg-boss, а пул он за собой не закрывает: у всех попыток пул один. */
  let pool: SQL | undefined

  const bus = createBusHandle(
    () => {
      pool ??= openBusPool(url(), name)
      return createBus({ sql: pool, supervise: shouldRegisterWorker(), schedule: shouldRunSchedules() })
    },
    async (boss) => {
      await ensureQueues(boss, queues)
      /* Расписание ссылается на очередь, поэтому после них, и только там, где расписания ведутся. */
      if (shouldRunSchedules()) {
        const { doubled, ...changes } = await ensureSchedules(boss, schedules, name)
        logger.info('расписания сведены с реестром', changes)
        if (doubled.length > 0) logger.warn('у расписаний есть строки под чужим ключом: тики пойдут дважды', doubled)
      }
    },
  )

  /* Цикл старта один на процесс: его ждёт и каждый потребитель, поэтому о сбое одна запись, а не по одной на очередь. */
  let starting: Promise<void> | undefined
  async function startInBackground(): Promise<void> {
    const started = await startUntilReady({
      start: bus.get,
      isStopping: bus.isStopping,
      onFailure: createStartFailureReporter('шина задач не стартовала'),
    })
    if (started) logger.info('шина задач запущена')
  }
  const whenStarted = (): Promise<void> => (starting ??= startInBackground())

  let stopping: Promise<void> | undefined
  async function stopBusThenPool(timeoutMs: number): Promise<void> {
    try {
      await bus.stop(timeoutMs)
    } finally {
      await pool?.close({ timeout: 5 })
    }
  }
  const stop = (timeoutMs: number): Promise<void> => (stopping ??= stopBusThenPool(timeoutMs))

  const work: Jobs<string, string>['work'] = async (queue, schema, handler, workOptions = {}) => {
    const spec = queues[queue]
    if (spec === undefined) throw new Error(`очереди ${queue} нет в реестре`)
    const registered = await startUntilReady({
      start: async () => {
        await whenStarted()
        await registerWorker(await bus.get(), queue, spec, schema, handler, workOptions)
      },
      isStopping: bus.isStopping,
      onFailure: createStartFailureReporter(`${queue}: потребитель не поставлен`),
    })
    if (registered) logger.info(`${queue}: потребитель поставлен`)
    return registered
  }

  return {
    get: bus.get,
    send: async (queue, body, sendOptions) => (await bus.get()).send(queue, body, sendOptions),
    work,
    workSchedules: async (handlers) => {
      const registered = await Promise.all(
        Object.entries<JobHandler<ScheduleTick>>(handlers).map(([queue, handler]) =>
          work(queue, scheduleTickSchema, handler),
        ),
      )
      return registered.every(Boolean)
    },
    plugin: (register) => (nitroApp) => {
      assertBunVersion()
      /* Dev-сервер перезапускает приложение: новый экземпляр не должен застать старую шину живой. */
      nitroApp.hooks.hook('close', () => {
        void stop(2_000).catch(() => undefined)
      })
      if (!shouldRegisterWorker()) return
      void whenStarted()
      register()
    },
    stop,
    startupBarrier: () => (import.meta.dev || !shouldRegisterWorker() ? 'off' : bus.isStarted()),
  }
}
