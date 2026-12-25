/* Modules that `setup.ts` writes into the production build. */

declare module '#nuxt-stack/sentry/config' {
  export const dsn: string
  export const release: string | undefined
  export const tunnelIngestUrl: string
  export const ignoreErrors: (string | RegExp)[]
}

declare module '#nuxt-stack/sentry/error-filter' {
  const errorReportFilter: (error: unknown) => boolean
  export default errorReportFilter
}

declare module '#nuxt-stack/sentry/trace-link' {
  /** `undefined`: the project has no `@opentelemetry/api`. */
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import is forbidden in a module declaration (TS2439) */
  export const traceLinkIntegration: (() => import('@sentry/core').Integration) | undefined
}
