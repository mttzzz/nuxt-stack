import { flush as flushSentry } from '@sentry/bun'
import type { NitroAppPlugin } from 'nitro/types'

import { createLogger } from '../sentry/runtime/logger.ts'
import { EXPIRED, withDeadline } from './deadline.ts'
import { waitForBackgroundWork, waitForIdleRequests } from './requests.ts'

/* ВЫКЛЮЧЕНИЕ ПОДА ПО SIGTERM. Готовность снимается сразу; затем приём работы останавливается, а начатая доигрывает: шина задач и
   HTTP-запросы ждутся вместе. Клиенты и пулы закрываются только после них — задачам и запросам они нужны до конца. Сервер
   всё это время отвечает: запрос, который шлюз ещё успел прислать, тоже доиграет. Каждое ожидание ограничено: сумма потолков
   (`budgetMs`) обязана укладываться в грейс пода, иначе его оборвёт SIGKILL. */

export interface ShutdownStep {
  name: string
  close: (timeoutMs: number) => Promise<unknown>
  timeoutMs: number
}

export interface GracefulShutdownOptions {
  /** Сколько ждать HTTP-запросы, их работу после ответа и задачи Nitro, считая от сигнала; по умолчанию 10 секунд. */
  requestsTimeoutMs?: number
  /** Остановить приём работы (шина задач): все разом, вместе с ожиданием запросов. */
  drain?: readonly ShutdownStep[]
  /** Затем закрыть клиенты и пулы — по порядку. */
  close?: readonly ShutdownStep[]
}

const SIGNALS = ['SIGTERM', 'SIGINT'] as const
const SENTRY_FLUSH_TIMEOUT_MS = 2_000
/* Dev-сервер перезапускают часто, и терять там нечего. */
const DEV_TIMEOUT_MS = 2_000

const logger = createLogger('shutdown')

let shuttingDown = false

/** Процесс выключается: с этого момента проба готовности отвечает 503. */
export function isShuttingDown(): boolean {
  return shuttingDown
}

/* Не уложился — штатный исход выкатки посреди долгой задачи: info, иначе событие Sentry приходило бы с каждой. Исключение — поломка
   самого шага; остальным шагам она не мешает. */
async function runStep({ name, close, timeoutMs }: ShutdownStep): Promise<void> {
  const limitMs = import.meta.dev ? Math.min(timeoutMs, DEV_TIMEOUT_MS) : timeoutMs
  try {
    if ((await withDeadline(close(limitMs), limitMs)) === EXPIRED) {
      logger.info(`${name}: не уложился в ${limitMs} мс`)
    }
  } catch (error) {
    logger.error(`${name}: остановка не удалась`, error)
  }
}

type NitroHooks = Parameters<NitroAppPlugin>[0]['hooks']

/* Хук `shutdown` Nitro: планировщик перестаёт запускать задачи, а начатые отдаёт в `waitUntil`. Обычно его зовёт обработчик
   сигналов srvx, но вход пакета его выключает. */
async function stopNitroTasks(hooks: NitroHooks): Promise<void> {
  const running: Promise<unknown>[] = []
  await hooks.callHook('shutdown', {
    waitUntil: (work) => {
      running.push(work)
    },
    /* Никогда не срабатывает: на него Nitro пишет console.warn, а это событие Sentry на каждой выкатке посреди долгой задачи. */
    signal: new AbortController().signal,
  })
  await Promise.all(running)
}

function createShutdown({ requestsTimeoutMs = 10_000, drain = [], close = [] }: GracefulShutdownOptions) {
  const steps = [...close, { name: 'Sentry', close: flushSentry, timeoutMs: SENTRY_FLUSH_TIMEOUT_MS }]

  async function run(signal: string, hooks: NitroHooks): Promise<void> {
    if (shuttingDown) return
    shuttingDown = true
    const startedAt = performance.now()
    logger.info(`${signal}: выключаюсь`)

    const scheduler = { name: 'планировщик Nitro', close: () => stopNitroTasks(hooks), timeoutMs: requestsTimeoutMs }
    await Promise.all([scheduler, ...drain].map(runStep))
    /* После шагов, а не рядом с ними: запрос, пришедший под конец дренажа, тоже надо дождаться. */
    const leftMs = (): number => requestsTimeoutMs - (performance.now() - startedAt)
    const unfinished = await waitForIdleRequests(leftMs())
    if (unfinished > 0) logger.error('HTTP-запросы не завершились к выключению и будут оборваны', { unfinished })
    if (!(await waitForBackgroundWork(leftMs()))) logger.error('работа после ответа (waitUntil) будет оборвана')
    for (const step of steps) {
      /* oxlint-disable-next-line no-await-in-loop -- закрывать можно только по порядку */
      await runStep(step)
    }

    logger.info(`выключился за ${Math.round(performance.now() - startedAt)} мс`)
    process.exit(0)
  }

  return {
    run,
    budgetMs:
      Math.max(requestsTimeoutMs, ...drain.map((step) => step.timeoutMs)) +
      steps.reduce((total, step) => total + step.timeoutMs, 0),
  }
}

/** Плагин Nitro, который выключает процесс, и `budgetMs` — худший случай от сигнала до выхода. Подключается один раз: у второго шаги
 *  не выполнятся. */
export function defineGracefulShutdown(options: GracefulShutdownOptions): { plugin: NitroAppPlugin; budgetMs: number } {
  const { run, budgetMs } = createShutdown(options)
  return {
    plugin({ hooks }) {
      /* Воркер пререндера живёт внутри сборки: перехваченный там сигнал выдал бы прерванную сборку за удачную. */
      if (import.meta.prerender) return
      for (const signal of SIGNALS) process.on(signal, () => void run(signal, hooks))
    },
    budgetMs,
  }
}

/** Выключение для проекта, который плагин не подключил; ставит вход пакета. Без единого обработчика процесс с PID 1 о SIGTERM не
 *  узнаёт — ядро сигнал отбрасывает, — и под живёт до SIGKILL.
 *
 *  Решает первый сигнал, а не старт сервера: плагин, стоящий за асинхронным, подключается уже после старта. Есть другой обработчик —
 *  плагин выключения или свой у проекта — процесс завершает он: второе выключение оборвало бы его дренаж. */
export function installDefaultShutdown(hooks: NitroHooks): void {
  const { run } = createShutdown({})
  let decided = false
  for (const signal of SIGNALS) {
    /* Первым в очереди: обработчик `once` к своему вызову уже снят, и после него в счёте его не видно. */
    process.prependListener(signal, () => {
      if (decided) return
      decided = true
      if (process.listenerCount(signal) > 1) return
      logger.info('плагина выключения нет: жду только запросы и выхожу')
      void run(signal, hooks)
    })
  }
}
