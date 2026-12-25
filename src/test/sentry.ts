import { type ErrorReportFilter, isReported } from '../sentry/runtime/utils/capture-nitro-error.ts'

/** Whether an error thrown by an endpoint reaches Sentry with the project's filter: the same code decides as in the built server. */
export const reachesSentry = (error: unknown, errorReportFilter: ErrorReportFilter): boolean =>
  isReported(error, errorReportFilter)
