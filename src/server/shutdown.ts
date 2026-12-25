import { flush as flushSentry } from '@sentry/bun'
import type { NitroAppPlugin } from 'nitro/types'

import { createLogger } from '../sentry/runtime/logger.ts'
import { EXPIRED, withDeadline } from './deadline.ts'
import { waitForBackgroundWork, waitForIdleRequests } from './requests.ts'

/* POD SHUTDOWN ON SIGTERM. Readiness is withdrawn immediately; then intake of work stops and work already
   started runs to completion: the job bus and HTTP requests are awaited together. Clients and pools are closed
   only after them, since jobs and requests need them to the end. The server keeps responding all this time: a
   request the gateway still managed to send also runs to completion. Every wait is limited: the sum of the
   ceilings (`budgetMs`) must fit within the pod's grace period, otherwise SIGKILL cuts it off. */

export interface ShutdownStep {
  name: string
  close: (timeoutMs: number) => Promise<unknown>
  timeoutMs: number
}

export interface GracefulShutdownOptions {
  /** How long to wait for HTTP requests, their post-response work and Nitro tasks, counted from the signal; 10 seconds by default. */
  requestsTimeoutMs?: number
  /** Stop intake of work (job bus): all in parallel, together with waiting for requests. */
  drain?: readonly ShutdownStep[]
  /** Then close clients and pools, in order. */
  close?: readonly ShutdownStep[]
}

const SIGNALS = ['SIGTERM', 'SIGINT'] as const
const SENTRY_FLUSH_TIMEOUT_MS = 2_000
/* The dev server is restarted often, and there is nothing to lose there. */
const DEV_TIMEOUT_MS = 2_000

const logger = createLogger('shutdown')

let shuttingDown = false

/** The process is shutting down: from this moment the readiness probe returns 503. */
export function isShuttingDown(): boolean {
  return shuttingDown
}

/* Not finishing in time is a normal outcome of a rollout in the middle of a long job: info, otherwise every rollout
   would produce a Sentry event. The exception to this is a failure of the step itself; it does not hinder the other steps. */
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

/* Nitro's `shutdown` hook: the scheduler stops starting tasks and hands the started ones to `waitUntil`. Normally
   the srvx signal handler calls it, but the package entry disables that handler. */
async function stopNitroTasks(hooks: NitroHooks): Promise<void> {
  const running: Promise<unknown>[] = []
  await hooks.callHook('shutdown', {
    waitUntil: (work) => {
      running.push(work)
    },
    /* Never fires: when it does, Nitro writes console.warn, which is a Sentry event on every rollout in the middle of a long job. */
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
    /* After the steps, not alongside them: a request that arrived near the end of the drain must be awaited too. */
    const leftMs = (): number => requestsTimeoutMs - (performance.now() - startedAt)
    const unfinished = await waitForIdleRequests(leftMs())
    if (unfinished > 0) logger.error('HTTP-запросы не завершились к выключению и будут оборваны', { unfinished })
    if (!(await waitForBackgroundWork(leftMs()))) logger.error('работа после ответа (waitUntil) будет оборвана')
    for (const step of steps) {
      /* oxlint-disable-next-line no-await-in-loop -- closing is only possible in order */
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

/** A Nitro plugin that shuts the process down, and `budgetMs`, the worst case from signal to exit. Registered once:
 *  the steps of a second one will not run. */
export function defineGracefulShutdown(options: GracefulShutdownOptions): { plugin: NitroAppPlugin; budgetMs: number } {
  const { run, budgetMs } = createShutdown(options)
  return {
    plugin({ hooks }) {
      /* The prerender worker lives inside the build: a signal intercepted there would pass an interrupted build off as successful. */
      if (import.meta.prerender) return
      for (const signal of SIGNALS) process.on(signal, () => void run(signal, hooks))
    },
    budgetMs,
  }
}

/** Shutdown for a project that has not registered the plugin; installed by the package entry. Without a single handler
 *  a process with PID 1 never learns of SIGTERM (the kernel discards the signal), and the pod lives until SIGKILL.
 *
 *  The first signal decides, not server start: a plugin that comes after an async one is registered after start.
 *  If there is another handler (the shutdown plugin or the project's own), it terminates the process: a second
 *  shutdown would cut off its drain. */
export function installDefaultShutdown(hooks: NitroHooks): void {
  const { run } = createShutdown({})
  let decided = false
  for (const signal of SIGNALS) {
    /* First in the queue: a `once` handler is already removed by the time it is called, so once it has been called,
       the listener count no longer shows it. */
    process.prependListener(signal, () => {
      if (decided) return
      decided = true
      if (process.listenerCount(signal) > 1) return
      logger.info('плагина выключения нет: жду только запросы и выхожу')
      void run(signal, hooks)
    })
  }
}
