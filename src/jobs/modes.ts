/* The environment sets the process mode. It is read on every call: tests change it between cases. */

interface Mode {
  /** Dev server; defaults to the build flag. */
  isDev?: boolean
}

/** Whether the process takes jobs: production yes, dev and the test server no. `NUXT_WORKERS=1` enables consumers in any mode. */
export function shouldRegisterWorker({ isDev = import.meta.dev }: Mode = {}): boolean {
  if (process.env.NUXT_WORKERS === '1') return true
  return !isDev && !isTestMode()
}

/** Whether the process runs schedules. A tick produces work in the outside world (emails, reconciliations,
 *  bucket cleanup), so an explicit `NUXT_JOBS_SCHEDULE=1` from the production config is required, and in dev and
 *  on the test server there are no schedules under any flags. */
export function shouldRunSchedules({ isDev = import.meta.dev }: Mode = {}): boolean {
  return process.env.NUXT_JOBS_SCHEDULE === '1' && !isDev && !isTestMode()
}

/** Test server: jobs are put in the queue but not executed. */
export function isTestMode(): boolean {
  return process.env.NUXT_TEST_MODE === '1'
}
