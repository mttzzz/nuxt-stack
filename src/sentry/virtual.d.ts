/* Модули, которые `setup.ts` пишет в прод-сборку. */

declare module '#nuxt-stack/sentry/config' {
  export const dsn: string
  export const release: string | undefined
  export const tunnelIngestUrl: string
  export const ignoreErrors: (string | RegExp)[]
  export const disabledRoutes: RegExp[]
}

declare module '#nuxt-stack/sentry/error-filter' {
  const errorReportFilter: (error: unknown) => boolean
  export default errorReportFilter
}

declare module '#nuxt-stack/sentry/trace-link' {
  /** `undefined` — у проекта нет `@opentelemetry/api`. */
  /* oxlint-disable-next-line typescript/consistent-type-imports -- обычный импорт в объявлении модуля запрещён (TS2439) */
  export const traceLinkIntegration: (() => import('@sentry/core').Integration) | undefined
}
