import { afterEach, beforeEach, expect, it } from 'bun:test'

import { shouldRegisterWorker, shouldRunSchedules } from '../../src/jobs/index.ts'

/* A mistake is costly both ways: a test server with consumers would execute other people's jobs, schedules in
   the lane would send emails from a copy of prod, and prod without consumers would silently pile up the queue. */

const FLAGS = ['NUXT_WORKERS', 'NUXT_TEST_MODE', 'NUXT_JOBS_SCHEDULE'] as const
let saved: NodeJS.ProcessEnv = {}

beforeEach(() => {
  saved = { ...process.env }
  for (const flag of FLAGS) delete process.env[flag]
})
afterEach(() => {
  for (const flag of FLAGS) delete process.env[flag]
  Object.assign(process.env, saved)
})

interface Case {
  where: string
  isDev?: boolean
  env?: Partial<Record<(typeof FLAGS)[number], string>>
  workers: boolean
  schedules: boolean
}

it.each<Case>([
  { where: 'прод', workers: true, schedules: false },
  { where: 'прод с флагом расписаний', env: { NUXT_JOBS_SCHEDULE: '1' }, workers: true, schedules: true },
  { where: 'dev', isDev: true, workers: false, schedules: false },
  {
    where: 'dev с потребителями и флагом расписаний',
    isDev: true,
    env: { NUXT_WORKERS: '1', NUXT_JOBS_SCHEDULE: '1' },
    workers: true,
    schedules: false,
  },
  { where: 'сервер тестов', env: { NUXT_TEST_MODE: '1' }, workers: false, schedules: false },
  {
    where: 'сервер тестов со всеми флагами',
    env: { NUXT_TEST_MODE: '1', NUXT_WORKERS: '1', NUXT_JOBS_SCHEDULE: '1' },
    workers: true,
    schedules: false,
  },
])('$where: потребители — $workers, расписания — $schedules', ({ isDev = false, env = {}, workers, schedules }) => {
  Object.assign(process.env, env)

  expect(shouldRegisterWorker({ isDev })).toBe(workers)
  expect(shouldRunSchedules({ isDev })).toBe(schedules)
})
