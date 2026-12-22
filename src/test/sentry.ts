import { type ErrorReportFilter, isReported } from '../sentry/runtime/utils/capture-nitro-error.ts'

/** Дойдёт ли до Sentry ошибка, которую бросила ручка, с фильтром проекта: решает тот же код, что и в собранном сервере. */
export const reachesSentry = (error: unknown, errorReportFilter: ErrorReportFilter): boolean =>
  isReported(error, errorReportFilter)
