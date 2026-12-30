export interface SentryOptions {
  /** Project DSN. A literal: everyone can see it in the browser, it is not a secret. `SENTRY_DSN` of the pod sends all events elsewhere, without a build. */
  dsn: string
  /** Sentry organization and project the build uploads source maps to. */
  org: string
  project: string
  /**
   * Keep quiet about browser network failures («Failed to fetch», «Load failed», «NetworkError…», including
   * through `$fetch`) and about «Page not found:». A real API failure shows up as server 5xx. Defaults to `false`.
   */
  ignoreNetworkErrors?: boolean
  /** What the browser does not report, on top of the built-in list: a substring or an expression for the text of the error. No effect on the server. */
  additionalIgnorePatterns?: (string | RegExp)[]
  /**
   * A file with `export default (error: unknown) => boolean`: `false` means the request error is not sent to Sentry.
   * Intentional 4xx are filtered out even without it.
   * Example: `~~/server/utils/error-filter`.
   */
  errorReportFilter?: string
  /** `false`: browser sends nothing to Sentry: a site without JavaScript. No script in `<head>`, no tunnel. */
  client?:
    | false
    | {
        /**
         * Paths where browser Sentry does not work at all: public pages whose environment cannot be fixed. `/a` is
         * exactly this path, `*` is one segment, `/**` at the end is everything under the prefix. The address the
         * document was opened with decides; navigation inside the SPA does not change it.
         */
        disabledRoutes?: string[]
      }
}

/** `runtimeConfig.public.sentry`. */
export interface PublicSentryConfig {
  dsn: string
  /** App address through which the browser sends events: blockers cut direct requests to Sentry. */
  tunnelEndpoint: string
  /** `SENTRY_RELEASE` of the build. */
  release?: string
}
