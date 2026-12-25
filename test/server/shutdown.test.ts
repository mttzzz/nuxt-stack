import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { defineGracefulShutdown, type ShutdownStep } from '../../src/server/shutdown.ts'
import type { Scenario } from './helpers/shutdown-process.ts'

/* A real process and a real signal. The built server checks the order of steps and the response to a request
   in the middle of shutdown (build.test.ts); here we check what happens when a step or a request does not finish. */

interface Outcome {
  code: number
  /** Completed steps, in order. */
  steps: string[]
  /** What went out at levels below error and what as an error (in production, a Sentry event). */
  info: string
  errors: string
}

async function shutdown(scenario: Scenario): Promise<Outcome> {
  const child = Bun.spawn(
    ['bun', join(import.meta.dirname, 'helpers', 'shutdown-process.ts'), JSON.stringify(scenario)],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  let info = ''
  const reading = (async () => {
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      if (info === '') child.kill('SIGTERM')
      info += chunk
    }
  })()
  const [code, errors] = await Promise.all([child.exited, Bun.readableStreamToText(child.stderr), reading])
  return {
    code,
    steps: [...info.matchAll(/^step (?<name>.+)$/gmu)].map((match) => match.groups?.name ?? ''),
    info,
    errors,
  }
}

describe('выключение, в котором не всё завершилось', () => {
  test('шаг не уложился в срок — строка info, остальные шаги идут дальше', async () => {
    const { code, steps, info, errors } = await shutdown({
      drain: [{ name: 'jobs', timeoutMs: 100, outcome: 'hang' }],
      close: [
        { name: 'redis', timeoutMs: 100, outcome: 'hang' },
        { name: 'postgres', timeoutMs: 1_000, outcome: 'ok' },
      ],
    })

    expect([code, steps, errors]).toEqual([0, ['postgres'], ''])
    expect(info).toContain('jobs: не уложился в 100 мс')
    expect(info).toContain('redis: не уложился в 100 мс')
  })

  test('шаг сломался — ошибка с причиной, остальные шаги идут дальше', async () => {
    const { code, steps, errors } = await shutdown({
      drain: [{ name: 'jobs', timeoutMs: 1_000, outcome: 'fail' }],
      close: [{ name: 'postgres', timeoutMs: 1_000, outcome: 'ok' }],
    })

    expect([code, steps]).toEqual([0, ['postgres']])
    expect(errors).toContain('jobs сломан')
  })

  test('запрос завис дольше потолка — ошибка, и только потом закрываются пулы', async () => {
    const { code, steps, errors } = await shutdown({
      hangingRequest: true,
      requestsTimeoutMs: 100,
      close: [{ name: 'postgres', timeoutMs: 1_000, outcome: 'ok' }],
    })

    expect([code, steps]).toEqual([0, ['postgres']])
    expect(errors).toMatch(/будут оборваны.*unfinished: 1/su)
  })
})

test('работа после ответа зависла — тот же потолок, что у запросов, ошибка, и только потом закрываются пулы', async () => {
  const { code, steps, errors } = await shutdown({
    hangingWork: true,
    requestsTimeoutMs: 100,
    close: [{ name: 'postgres', timeoutMs: 1_000, outcome: 'ok' }],
  })

  expect([code, steps]).toEqual([0, ['postgres']])
  expect(errors).toContain('работа после ответа (waitUntil) будет оборвана')
})

describe('обработчиков сигнала несколько — выключение одно', () => {
  test.each<[string, Scenario['handlers']]>([
    ['плагин подключён дважды', ['plugin', 'plugin', 'default']],
    ['плагин подключился после старта сервера', ['default', 'plugin']],
  ])('%s: его шаги выполняются один раз', async (_name, handlers) => {
    const { code, steps, info } = await shutdown({
      handlers,
      drain: [{ name: 'jobs', timeoutMs: 1_000, outcome: 'ok' }],
      close: [{ name: 'postgres', timeoutMs: 1_000, outcome: 'ok' }],
    })

    expect([code, steps]).toEqual([0, ['jobs', 'postgres']])
    expect(info).not.toContain('плагина выключения нет')
  })

  test('свой обработчик проекта доигрывает до конца, даже если сигнал повторился', async () => {
    const { code, steps } = await shutdown({ handlers: ['own', 'default'] })

    expect([code, steps]).toEqual([7, ['own']])
  })
})

const step = (timeoutMs: number): ShutdownStep => ({ name: 'step', timeoutMs, close: () => Promise.resolve() })

test('budgetMs — худший случай: дренаж и запросы идут вместе, остальное по очереди', () => {
  const SENTRY_MS = 2_000

  expect(
    defineGracefulShutdown({ requestsTimeoutMs: 60_000, drain: [step(30_000)], close: [step(2_000), step(5_000)] })
      .budgetMs,
  ).toBe(60_000 + 2_000 + 5_000 + SENTRY_MS)
  expect(defineGracefulShutdown({ requestsTimeoutMs: 10_000, drain: [step(30_000), step(1_000)] }).budgetMs).toBe(
    30_000 + SENTRY_MS,
  )
})
