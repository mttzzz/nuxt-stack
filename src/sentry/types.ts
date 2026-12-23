export interface SentryOptions {
  /** DSN проекта. Литералом: в браузере он виден всем, секретом не является. */
  dsn: string
  /** Организация и проект Sentry, куда сборка грузит карты исходников. */
  org: string
  project: string
  /**
   * Молчать о сетевых сбоях браузера («Failed to fetch», «Load failed», «NetworkError…», в том числе через `$fetch`) и о «Page not
   * found:». Настоящий отказ API виден по серверным 5xx. По умолчанию `false`.
   */
  ignoreNetworkErrors?: boolean
  /** Шум самого проекта поверх встроенного списка: `ignoreErrors` браузерного SDK. На сервере не действует. */
  additionalIgnorePatterns?: (string | RegExp)[]
  /**
   * Файл с `export default (error: unknown) => boolean`: `false` — ошибка запроса в Sentry не уходит. Намеренные 4xx отсеяны и без него.
   * Пример: `~~/server/utils/error-filter`.
   */
  errorReportFilter?: string
  /** `false` — браузер в Sentry ничего не шлёт: сайт без JavaScript. Нет ни скрипта в `<head>`, ни туннеля, и `@sentry/vue` не нужен. */
  client?:
    | false
    | {
        /**
         * Пути, на которых браузерный Sentry не работает вовсе: публичные страницы, чьё окружение не починить. `/a` — ровно этот путь,
         * `*` — один сегмент, `/**` в конце — всё под префиксом. Решает адрес, с которым открыт документ; переход внутри SPA его не меняет.
         */
        disabledRoutes?: string[]
      }
}

/** `runtimeConfig.public.sentry`. */
export interface PublicSentryConfig {
  dsn: string
  /** Адрес приложения, через который браузер шлёт события: прямые запросы к Sentry режут блокировщики. */
  tunnelEndpoint: string
  /** `SENTRY_RELEASE` сборки. */
  release?: string
}
