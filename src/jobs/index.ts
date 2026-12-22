/* Шина задач: pg-boss поверх Bun.SQL. Схему ставит шаг мигратора `./jobs/migrate`. */

export { createJobs, type Jobs, type JobsOptions } from './create-jobs.ts'
export { isTestMode, shouldRegisterWorker, shouldRunSchedules } from './modes.ts'
export { ASSETS_ROTATION, defineQueues, ensureQueues, type QueueSpec, SCHEDULE_TICK } from './queues.ts'
export {
  defineSchedules,
  ensureSchedules,
  SCHEDULE_TICK_DATA,
  type ScheduleSpec,
  type ScheduleTick,
  scheduleTickSchema,
} from './schedules.ts'
export type { JobHandler, JobInfo, WorkOptions } from './worker.ts'
