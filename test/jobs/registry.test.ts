import { describe, expect, it } from 'bun:test'

import {
  ASSETS_ROTATION,
  defineQueues,
  defineSchedules,
  type QueueSpec,
  SCHEDULE_TICK,
  type ScheduleSpec,
} from '../../src/jobs/index.ts'

/* A malformed registry entry must crash the process on load: pg-boss would silently accept some of these errors, and the rest would surface
   on the first pod of a rollout. */

const MAIL = {
  expireInSeconds: 120,
  retentionSeconds: 3_600,
  deleteAfterSeconds: 3_600,
  retryLimit: 2,
  retryDelay: 2,
  retryBackoff: true,
  retryDelayMax: 30,
} as const satisfies QueueSpec
const TICK = { ...SCHEDULE_TICK, expireInSeconds: 300 }

describe('реестр очередей', () => {
  it('готовые политики и границы допустимого проходят', () => {
    expect(() =>
      defineQueues({
        'mail.send': MAIL,
        'sla.check': TICK,
        'assets.gc': ASSETS_ROTATION,
        'a/b-c_1': { ...MAIL, expireInSeconds: 86_400, retentionSeconds: 1, deleteAfterSeconds: 0 },
        fast: { ...MAIL, retryDelay: 0, retryDelayMax: 0, pollingIntervalSeconds: 0.5 },
        pulse: { ...MAIL, expireInSeconds: 11, heartbeatSeconds: 10 },
        short: { ...SCHEDULE_TICK, expireInSeconds: 30, heartbeatSeconds: undefined },
      }),
    ).not.toThrow()
  })

  it.each<[string, object, string]>([
    ['mail send', {}, 'в имени допустимы'],
    ['mail', { expireInSeconds: 0 }, 'expireInSeconds 0 вне 1…86400'],
    ['mail', { expireInSeconds: 86_401 }, 'expireInSeconds 86401 вне 1…86400'],
    ['mail', { retryLimit: 1.5 }, 'retryLimit 1.5: нужно целое'],
    ['mail', { retryDelay: -1 }, 'retryDelay -1: нужно целое'],
    ['mail', { retryBackoff: false }, 'retryDelayMax задан без retryBackoff'],
    ['mail', { retryDelayMax: 1 }, 'retryDelayMax меньше retryDelay'],
    ['mail', { retentionSeconds: 0 }, 'retentionSeconds меньше секунды'],
    ['mail', { deleteAfterSeconds: -1 }, 'deleteAfterSeconds отрицателен'],
    ['mail', { pollingIntervalSeconds: 0.1 }, 'pollingIntervalSeconds меньше 0.5'],
    ['mail', { heartbeatSeconds: 9 }, 'heartbeatSeconds 9: нужно целое число не меньше 10'],
    ['mail', { heartbeatSeconds: 10.5 }, 'heartbeatSeconds 10.5: нужно целое число не меньше 10'],
    ['mail', { heartbeatSeconds: 120 }, 'heartbeatSeconds 120 не меньше expireInSeconds 120'],
    [
      'tick',
      { ...SCHEDULE_TICK, expireInSeconds: 110 },
      'heartbeatSeconds 180 не меньше expireInSeconds 110: напишите',
    ],
    ['mail', { retryLimits: 3 }, 'неизвестная опция retryLimits'],
  ])('%s с %p: отказ «%s»', (name, change, problem) => {
    expect(() => defineQueues({ [name]: { ...MAIL, ...change } })).toThrow(`${name}: ${problem}`)
  })

  it('все нарушения называются сразу, а не по одному за запуск', () => {
    const broken = { first: { ...MAIL, retryLimit: -1 }, second: { ...MAIL, expireInSeconds: 0, retentionSeconds: 0 } }

    expect(() => defineQueues(broken)).toThrow(
      [
        'реестр очередей:',
        'first: retryLimit -1: нужно целое число не меньше нуля',
        'second: expireInSeconds 0 вне 1…86400',
        'second: retentionSeconds меньше секунды',
      ].join('\n'),
    )
  })
})

const define = (spec: ScheduleSpec): unknown => defineSchedules({ tick: spec }, { tick: TICK })

describe('реестр расписаний', () => {
  it.each<ScheduleSpec>([
    { cron: '*/10 * * * *', missed: 'skip' },
    { cron: '25 * * * *', missed: 'skip' },
    { cron: '0,30 8-18/2 * * 1-5', missed: 'skip' },
    { cron: '40 4 * * *', missed: 'once' },
    { cron: '15 4 * * 1', missed: 'once' },
    { cron: '0 0 31 12 7', missed: 'once' },
  ])('$cron, $missed: годится', (spec) => {
    expect(() => define(spec)).not.toThrow()
  })

  it.each([
    ['0 4 * *', 'нужно пять полей, получено 4'],
    ['0 0 4 * * *', 'нужно пять полей, получено 6'],
    ['60 * * * *', 'минута «60»: вне 0…59'],
    ['* 24 * * *', 'час «24»: вне 0…23'],
    ['* * 0 * *', 'день месяца «0»: вне 1…31'],
    ['* * * 13 *', 'месяц «13»: вне 1…12'],
    ['* * * * 1-8', 'день недели «1-8»: вне 0…7'],
    ['30-10 * * * *', 'диапазон задан наоборот'],
    ['*/0 * * * *', 'шаг меньше единицы'],
    ['* * * * MON', 'день недели «MON»: допустимы'],
  ])('cron «%s»: отказ «%s»', (cron, problem) => {
    expect(() => define({ cron, missed: 'skip' })).toThrow(problem)
  })

  /* A daily tick missed during a rollout would wait for the next day, and a frequent one would be catching up
     with itself after downtime. */
  it('политика пропуска идёт за частотой', () => {
    expect(() => define({ cron: '40 4 * * *', missed: 'skip' })).toThrow('нужен once')
    expect(() => define({ cron: '*/10 * * * *', missed: 'once' })).toThrow('нужен skip')
  })

  it('расписание без очереди — отказ: тикам некуда падать', () => {
    const schedules = { tick: { cron: '*/10 * * * *', missed: 'skip' } } as const

    // @ts-expect-error — the compiler rejects it first
    expect(() => defineSchedules(schedules, { other: TICK })).toThrow('tick: нет одноимённой очереди')
  })
})
