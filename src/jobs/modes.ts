/* Режим процесса задаёт окружение. Оно читается на каждом вызове: тесты меняют его между случаями. */

interface Mode {
  /** Dev-сервер; по умолчанию — флаг сборки. */
  isDev?: boolean
}

/** Берёт ли процесс задачи: прод — да, dev и сервер тестов — нет. `NUXT_WORKERS=1` включает потребителей в любом режиме. */
export function shouldRegisterWorker({ isDev = import.meta.dev }: Mode = {}): boolean {
  if (process.env.NUXT_WORKERS === '1') return true
  return !isDev && !isTestMode()
}

/** Ведёт ли процесс расписания. Тик порождает работу во внешнем мире — письма, сверки, чистку бакета, — поэтому нужен явный
 *  `NUXT_JOBS_SCHEDULE=1` из конфигурации прода, а в dev и на сервере тестов расписаний нет ни при каких флагах. */
export function shouldRunSchedules({ isDev = import.meta.dev }: Mode = {}): boolean {
  return process.env.NUXT_JOBS_SCHEDULE === '1' && !isDev && !isTestMode()
}

/** Сервер тестов: задачи ложатся в очередь, но не исполняются. */
export function isTestMode(): boolean {
  return process.env.NUXT_TEST_MODE === '1'
}
